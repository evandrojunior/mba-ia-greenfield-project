import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ChannelsModule } from '../channels/channels.module';
import queueConfig from '../config/queue.config';
import { StorageModule } from '../storage/storage.module';
import { Video } from './entities/video.entity';
import { VideoDeliveryService } from './video-delivery.service';
import { VideoUploadsController } from './video-uploads.controller';
import { VideoUploadsService } from './video-uploads.service';
import { VIDEO_QUEUES } from './videos.constants';
import { VideosController } from './videos.controller';
import { VideosService } from './videos.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([Video]),
    BullModule.registerQueueAsync({
      name: VIDEO_QUEUES.PROCESSING,
      inject: [queueConfig.KEY],
      useFactory: (config: ConfigType<typeof queueConfig>) => ({
        connection: {
          host: config.host,
          port: config.port,
          // Com o Redis fora do ar, `add` falha logo em vez de prender a requisição HTTP.
          enableOfflineQueue: false,
        },
      }),
    }),
    ChannelsModule,
    StorageModule,
  ],
  controllers: [VideosController, VideoUploadsController],
  providers: [VideosService, VideoUploadsService, VideoDeliveryService],
  exports: [VideosService, VideoUploadsService],
})
export class VideosModule {}
