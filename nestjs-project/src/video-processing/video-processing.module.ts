import { Module } from '@nestjs/common';
import { MediaModule } from '../media/media.module';
import { StorageModule } from '../storage/storage.module';
import { VideosModule } from '../videos/videos.module';
import { VideoProcessingService } from './video-processing.service';
import { VideoProcessor } from './video.processor';

/** Só o worker importa este módulo: no `AppModule`, a API passaria a consumir os jobs. */
@Module({
  imports: [VideosModule, StorageModule, MediaModule],
  providers: [VideoProcessingService, VideoProcessor],
})
export class VideoProcessingModule {}
