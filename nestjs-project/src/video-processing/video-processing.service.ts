import { Injectable } from '@nestjs/common';
import { MediaService } from '../media/media.service';
import { StorageService } from '../storage/storage.service';
import {
  type VideoFailureReason,
  VideoProcessingStatus,
} from '../videos/entities/video.entity';
import { MEDIA_URL_EXPIRATION_SECONDS } from '../videos/videos.constants';
import { VideosService } from '../videos/videos.service';

@Injectable()
export class VideoProcessingService {
  constructor(
    private readonly videosService: VideosService,
    private readonly storage: StorageService,
    private readonly media: MediaService,
  ) {}

  /** O mesmo job pode chegar mais de uma vez: fora de `processing` não há o que fazer. */
  async process(videoId: string): Promise<void> {
    const video = await this.videosService.findById(videoId);
    if (video?.processing_status !== VideoProcessingStatus.PROCESSING) return;

    const url = await this.storage.signGetObject(video.original_key, {
      expiresIn: MEDIA_URL_EXPIRATION_SECONDS,
      endpoint: 'internal',
    });
    const metadata = await this.media.probe(url);
    const frame = await this.media.extractFrame(url, metadata.durationSeconds);

    // A thumbnail vem antes da transição: um vídeo `ready` sempre tem a sua no storage.
    const thumbnailKey = `videos/${video.id}/thumbnail.jpg`;
    await this.storage.putObject(thumbnailKey, frame, 'image/jpeg');
    await this.videosService.transition(
      video.id,
      VideoProcessingStatus.PROCESSING,
      {
        processing_status: VideoProcessingStatus.READY,
        thumbnail_key: thumbnailKey,
        duration_seconds: metadata.durationSeconds,
        width: metadata.width,
        height: metadata.height,
        video_codec: metadata.videoCodec,
        audio_codec: metadata.audioCodec,
        bitrate: metadata.bitrate,
        size_bytes: metadata.sizeBytes,
      },
    );
  }

  /** O original fica no storage, para permitir investigar ou reprocessar. */
  async markFailed(videoId: string, reason: VideoFailureReason): Promise<void> {
    await this.videosService.transition(
      videoId,
      VideoProcessingStatus.PROCESSING,
      {
        processing_status: VideoProcessingStatus.FAILED,
        failure_reason: reason,
      },
    );
  }
}
