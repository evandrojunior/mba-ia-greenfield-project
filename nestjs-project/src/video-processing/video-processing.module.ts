import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { MediaModule } from '../media/media.module';
import { StorageModule } from '../storage/storage.module';
import { VIDEO_QUEUES } from '../videos/videos.constants';
import { VideosModule } from '../videos/videos.module';
import { UploadCleanupProcessor } from './upload-cleanup.processor';
import { UploadCleanupScheduler } from './upload-cleanup.scheduler';
import { VideoProcessingService } from './video-processing.service';
import { VideoProcessor } from './video.processor';

/** Só o worker importa este módulo: no `AppModule`, a API passaria a consumir os jobs. */
@Module({
  imports: [
    BullModule.registerQueue({ name: VIDEO_QUEUES.UPLOAD_CLEANUP }),
    VideosModule,
    StorageModule,
    MediaModule,
  ],
  providers: [
    VideoProcessingService,
    VideoProcessor,
    UploadCleanupProcessor,
    UploadCleanupScheduler,
  ],
})
export class VideoProcessingModule {}
