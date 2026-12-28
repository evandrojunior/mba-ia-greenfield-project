import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { ChannelsService } from '../channels/channels.service';
import {
  ChannelNotFoundException,
  UploadExpiredException,
  VideoNotUploadingException,
} from '../common/exceptions/domain.exception';
import { StorageUploadNotFoundError } from '../storage/storage.errors';
import { StorageService, type StoredPart } from '../storage/storage.service';
import { Video, VideoProcessingStatus } from './entities/video.entity';
import {
  PART_URL_EXPIRATION_SECONDS,
  UPLOAD_PART_SIZE_BYTES,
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

/** Vídeo em `uploading`: nesse estado o multipart sempre existe. */
type UploadingVideo = Video & { upload_id: string };

@Injectable()
export class VideoUploadsService {
  private readonly logger = new Logger(VideoUploadsService.name);

  constructor(
    private readonly videosService: VideosService,
    private readonly channelsService: ChannelsService,
    private readonly storage: StorageService,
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
