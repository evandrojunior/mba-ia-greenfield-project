import { Processor, WorkerHost } from '@nestjs/bullmq';
import { VideoUploadsService } from '../videos/video-uploads.service';
import { VIDEO_QUEUES } from '../videos/videos.constants';

@Processor(VIDEO_QUEUES.UPLOAD_CLEANUP)
export class UploadCleanupProcessor extends WorkerHost {
  constructor(private readonly videoUploads: VideoUploadsService) {
    super();
  }

  async process(): Promise<void> {
    await this.videoUploads.expireStaleUploads();
  }
}
