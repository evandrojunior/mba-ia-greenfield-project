import { getQueueToken } from '@nestjs/bullmq';
import type { TestingModule } from '@nestjs/testing';
import type { Queue } from 'bullmq';
import { stopScheduledCleanup } from '../test/upload-cleanup';
import { createVideosTestingModule } from '../test/videos-testing-module';
import { VIDEO_QUEUES } from '../videos/videos.constants';
import { UploadCleanupScheduler } from './upload-cleanup.scheduler';
import { VideoProcessingModule } from './video-processing.module';

describe('UploadCleanupScheduler (integration)', () => {
  let module: TestingModule;
  let scheduler: UploadCleanupScheduler;
  let queue: Queue;

  beforeAll(async () => {
    module = await createVideosTestingModule([VideoProcessingModule]);
    scheduler = module.get(UploadCleanupScheduler, { strict: false });
    queue = module.get(getQueueToken(VIDEO_QUEUES.UPLOAD_CLEANUP), {
      strict: false,
    });
  }, 30000);

  afterAll(async () => {
    await stopScheduledCleanup(queue);
    await module.close();
  });

  it('should schedule the cleanup every hour when the worker starts', async () => {
    await expect(queue.getJobSchedulers()).resolves.toEqual([
      expect.objectContaining({ key: 'expire-uploads', every: 3_600_000 }),
    ]);
  });

  it('should keep a single schedule when registered again', async () => {
    await scheduler.onApplicationBootstrap();
    await scheduler.onApplicationBootstrap();

    await expect(queue.getJobSchedulersCount()).resolves.toBe(1);
    await expect(queue.getDelayedCount()).resolves.toBeLessThanOrEqual(1);
  });
});
