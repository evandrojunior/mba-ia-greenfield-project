import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { ChannelsService } from '../channels/channels.service';
import {
  ChannelNotFoundException,
  FileTooLargeException,
  InvalidUploadPartsException,
  QueueUnavailableException,
  UploadExpiredException,
  VideoNotFoundException,
  VideoNotUploadingException,
} from '../common/exceptions/domain.exception';
import {
  StorageInvalidPartsError,
  StorageUploadNotFoundError,
} from '../storage/storage.errors';
import {
  type CompletedPart,
  StorageService,
  type StoredPart,
} from '../storage/storage.service';
import {
  Video,
  VideoFailureReason,
  VideoProcessingStatus,
} from './entities/video.entity';
import {
  ENQUEUE_TIMEOUT_MS,
  MAX_VIDEO_SIZE_BYTES,
  PART_URL_EXPIRATION_SECONDS,
  UPLOAD_EXPIRATION_MS,
  UPLOAD_PART_SIZE_BYTES,
  VIDEO_JOBS,
  VIDEO_QUEUES,
} from './videos.constants';
import { VideosService } from './videos.service';

export interface InitiateUploadInput {
  filename: string;
  contentType: string;
  size: number;
}

export interface InitiatedUpload {
  video: Video;
  partSize: number;
  partCount: number;
}

export interface SignedPart {
  partNumber: number;
  url: string;
}

export interface ProcessVideoJobData {
  videoId: string;
}

/** Vídeo em `uploading`: nesse estado o multipart sempre existe. */
type UploadingVideo = Video & { upload_id: string };

@Injectable()
export class VideoUploadsService {
  private readonly logger = new Logger(VideoUploadsService.name);

  constructor(
    private readonly videosService: VideosService,
    private readonly channelsService: ChannelsService,
    private readonly storage: StorageService,
    @InjectQueue(VIDEO_QUEUES.PROCESSING)
    private readonly processingQueue: Queue<ProcessVideoJobData>,
  ) {}

  async initiate(
    userId: string,
    { filename, contentType, size }: InitiateUploadInput,
  ): Promise<InitiatedUpload> {
    const channel = await this.channelsService.findByUserId(userId);
    if (!channel) {
      throw new ChannelNotFoundException();
    }

    const id = randomUUID();
    const originalKey = `videos/${id}/original`;
    const uploadId = await this.storage.createMultipartUpload(
      originalKey,
      contentType,
    );

    try {
      const video = await this.videosService.createDraft({
        id,
        channel_id: channel.id,
        title: this.titleFrom(filename),
        original_filename: filename,
        original_key: originalKey,
        upload_id: uploadId,
      });
      return {
        video,
        partSize: UPLOAD_PART_SIZE_BYTES,
        partCount: Math.ceil(size / UPLOAD_PART_SIZE_BYTES),
      };
    } catch (error) {
      await this.discardOrphanUpload(originalKey, uploadId);
      throw error;
    }
  }

  async signParts(
    userId: string,
    publicId: string,
    partNumbers: number[],
  ): Promise<SignedPart[]> {
    const video = await this.findUploading(userId, publicId);
    return Promise.all(
      partNumbers.map(async (partNumber) => ({
        partNumber,
        url: await this.storage.signUploadPart(
          video.original_key,
          video.upload_id,
          partNumber,
          PART_URL_EXPIRATION_SECONDS,
        ),
      })),
    );
  }

  async listParts(userId: string, publicId: string): Promise<StoredPart[]> {
    const video = await this.findUploading(userId, publicId);
    try {
      return await this.storage.listParts(video.original_key, video.upload_id);
    } catch (error) {
      if (error instanceof StorageUploadNotFoundError) {
        throw new UploadExpiredException();
      }
      throw error;
    }
  }

  /** Repetir a chamada é seguro: montagem, transição e enfileiramento são idempotentes. */
  async complete(
    userId: string,
    publicId: string,
    parts: CompletedPart[],
  ): Promise<Video> {
    let video = await this.videosService.findOwned(publicId, userId);
    if (video.processing_status === VideoProcessingStatus.UPLOADING) {
      video = await this.finishUpload(video as UploadingVideo, parts);
    }
    if (video.processing_status !== VideoProcessingStatus.PROCESSING) {
      throw new VideoNotUploadingException();
    }
    await this.enqueueProcessing(video.id);
    return video;
  }

  async cancel(userId: string, publicId: string): Promise<void> {
    const video = await this.videosService.findOwned(publicId, userId);
    if (await this.removeUploading(video)) return;

    const current = await this.videosService.findById(video.id);
    throw current
      ? new VideoNotUploadingException()
      : new VideoNotFoundException();
  }

  /** Remove os uploads iniciados há mais de 24h. Roda em segundo plano, sem requisição para responder. */
  async expireStaleUploads(): Promise<void> {
    const stale =
      await this.videosService.findUploadingOlderThan(UPLOAD_EXPIRATION_MS);
    for (const video of stale) {
      try {
        await this.removeUploading(video);
      } catch (error) {
        // A falha em um não pode impedir a limpeza dos demais.
        this.logger.error(`Could not expire upload of ${video.id}`, error);
      }
    }
  }

  /**
   * Só quem removeu o registro mexe no storage, então uma conclusão já aceita nunca perde o objeto.
   * A remoção só vale depois da limpeza: sem o registro, ninguém mais acharia o que sobrou.
   */
  private async removeUploading(video: Video): Promise<boolean> {
    return this.videosService.deleteUploading(video.id, () =>
      this.discardUpload(video as UploadingVideo),
    );
  }

  private async discardUpload({
    original_key: key,
    upload_id: uploadId,
  }: UploadingVideo): Promise<void> {
    try {
      await this.storage.abortMultipartUpload(key, uploadId);
    } catch (error) {
      // Uma conclusão simultânea pode já ter consumido o multipart; o objeto é apagado a seguir.
      if (!(error instanceof StorageUploadNotFoundError)) throw error;
    }
    await this.storage.deleteObject(key);
  }

  private async finishUpload(
    video: UploadingVideo,
    parts: CompletedPart[],
  ): Promise<Video> {
    await this.assemble(video, parts);

    const size = await this.storage.getObjectSize(video.original_key);
    if (size === null) {
      throw new UploadExpiredException();
    }
    if (size > MAX_VIDEO_SIZE_BYTES) {
      await this.storage.deleteObject(video.original_key);
      await this.videosService.transition(
        video.id,
        VideoProcessingStatus.UPLOADING,
        {
          processing_status: VideoProcessingStatus.FAILED,
          failure_reason: VideoFailureReason.FILE_TOO_LARGE,
        },
      );
      throw new FileTooLargeException();
    }

    await this.videosService.transition(
      video.id,
      VideoProcessingStatus.UPLOADING,
      { processing_status: VideoProcessingStatus.PROCESSING },
    );
    // Se a transição não ocorreu, outro ator venceu a corrida: vale o estado atual do banco.
    const current = await this.videosService.findById(video.id);
    if (!current) {
      // Cancelado ou expirado durante a montagem: o objeto recém-montado ficaria órfão.
      await this.storage.deleteObject(video.original_key);
      throw new VideoNotFoundException();
    }
    return current;
  }

  private async assemble(
    video: UploadingVideo,
    parts: CompletedPart[],
  ): Promise<void> {
    try {
      await this.storage.completeMultipartUpload(
        video.original_key,
        video.upload_id,
        parts,
      );
    } catch (error) {
      if (error instanceof StorageInvalidPartsError) {
        throw new InvalidUploadPartsException();
      }
      // Sem multipart, ou uma chamada anterior já montou o objeto, ou o upload expirou:
      // quem decide é a existência do objeto, conferida em seguida.
      if (!(error instanceof StorageUploadNotFoundError)) throw error;
    }
  }

  private async enqueueProcessing(videoId: string): Promise<void> {
    try {
      await Promise.race([
        this.addProcessingJob(videoId),
        // Se o Redis nunca esteve no ar, `add` espera a primeira conexão sem falhar.
        this.failAfterEnqueueTimeout(),
      ]);
    } catch (error) {
      this.logger.error(`Could not enqueue video ${videoId}`, error);
      throw new QueueUnavailableException();
    }
  }

  private async failAfterEnqueueTimeout(): Promise<never> {
    await delay(ENQUEUE_TIMEOUT_MS, undefined, { ref: false });
    throw new Error('Timed out waiting for the queue');
  }

  private async addProcessingJob(videoId: string): Promise<void> {
    const job = await this.processingQueue.add(
      VIDEO_JOBS.PROCESS,
      { videoId },
      {
        jobId: videoId,
        attempts: 3,
        backoff: { type: 'exponential', delay: 30_000 },
      },
    );
    // `add` ignora um id que já existe. Um job falho com o vídeo ainda em `processing` indica que o
    // worker não conseguiu gravar o estado final: sem repetir, o vídeo ficaria preso.
    if (await job.isFailed()) {
      await job.retry('failed', {
        resetAttemptsMade: true,
        resetAttemptsStarted: true,
      });
    }
  }

  private async findUploading(
    userId: string,
    publicId: string,
  ): Promise<UploadingVideo> {
    const video = await this.videosService.findOwned(publicId, userId);
    if (video.processing_status !== VideoProcessingStatus.UPLOADING) {
      throw new VideoNotUploadingException();
    }
    return video as UploadingVideo;
  }

  private titleFrom(filename: string): string {
    return filename.replace(/\.[^.]*$/, '') || filename;
  }

  /** Quem chama relança o erro original; a falha daqui só vai para o log. */
  private async discardOrphanUpload(
    key: string,
    uploadId: string,
  ): Promise<void> {
    try {
      await this.storage.abortMultipartUpload(key, uploadId);
    } catch (error) {
      this.logger.error(`Could not abort orphan upload of ${key}`, error);
    }
  }
}
