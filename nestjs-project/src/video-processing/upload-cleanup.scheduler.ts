import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, type OnApplicationBootstrap } from '@nestjs/common';
import type { Queue } from 'bullmq';
import {
  UPLOAD_CLEANUP_INTERVAL_MS,
  VIDEO_JOBS,
  VIDEO_QUEUES,
} from '../videos/videos.constants';

@Injectable()
export class UploadCleanupScheduler implements OnApplicationBootstrap {
  constructor(
    @InjectQueue(VIDEO_QUEUES.UPLOAD_CLEANUP)
    private readonly queue: Queue,
  ) {}

  /** O id fixo faz cada reinício atualizar o agendamento em vez de criar outro. */
  async onApplicationBootstrap(): Promise<void> {
    await this.queue.upsertJobScheduler(
      VIDEO_JOBS.EXPIRE_UPLOADS,
      { every: UPLOAD_CLEANUP_INTERVAL_MS },
      {
        name: VIDEO_JOBS.EXPIRE_UPLOADS,
        data: {},
        opts: { removeOnComplete: true },
      },
    );
  }
}
