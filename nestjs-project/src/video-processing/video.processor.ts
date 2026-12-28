import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { type Job, UnrecoverableError } from 'bullmq';
import { InvalidMediaError } from '../media/media.errors';
import { VideoFailureReason } from '../videos/entities/video.entity';
import type { ProcessVideoJobData } from '../videos/video-uploads.service';
import { VIDEO_QUEUES } from '../videos/videos.constants';
import { VideoProcessingService } from './video-processing.service';

@Processor(VIDEO_QUEUES.PROCESSING)
export class VideoProcessor extends WorkerHost {
  private readonly logger = new Logger(VideoProcessor.name);

  constructor(private readonly videoProcessing: VideoProcessingService) {
    super();
  }

  async process(job: Job<ProcessVideoJobData>): Promise<void> {
    try {
      await this.videoProcessing.process(job.data.videoId);
    } catch (error) {
      if (!(error instanceof InvalidMediaError)) throw error;
      // Repetir daria o mesmo resultado, então o job falha já na primeira tentativa.
      throw Object.assign(new UnrecoverableError(error.message), {
        cause: error,
      });
    }
  }

  /** Pelo evento, e não dentro de `process`, para cobrir também o job travado pela queda do worker. */
  @OnWorkerEvent('failed')
  async onFailed(
    job: Job<ProcessVideoJobData> | undefined,
    error: Error,
  ): Promise<void> {
    if (!job) return;

    const { videoId } = job.data;
    this.logger.warn(
      `Processing of video ${videoId} failed (attempt ${job.attemptsMade}): ${error.message}`,
    );
    // Sem `finishedOn`, o BullMQ ainda vai tentar de novo.
    if (!job.finishedOn) return;

    // Um job travado também chega como `UnrecoverableError`; só a causa identifica a mídia inválida.
    const reason =
      error.cause instanceof InvalidMediaError
        ? VideoFailureReason.INVALID_MEDIA
        : VideoFailureReason.PROCESSING_ERROR;
    try {
      await this.videoProcessing.markFailed(videoId, reason);
    } catch (markError) {
      // Ninguém espera por este evento: sem o catch, a rejeição derrubaria o worker.
      this.logger.error(`Could not mark video ${videoId} as failed`, markError);
    }
  }
}
