import type { S3Client } from '@aws-sdk/client-s3';
import { getQueueToken } from '@nestjs/bullmq';
import type { TestingModule } from '@nestjs/testing';
import type { Queue } from 'bullmq';
import { DataSource, type Repository } from 'typeorm';
import { StorageUploadNotFoundError } from '../storage/storage.errors';
import { StorageService } from '../storage/storage.service';
import { cleanAllTables } from '../test/create-test-data-source';
import { createTestChannel, createTestVideo } from '../test/factories';
import { cleanTestBucket, createTestS3Client } from '../test/storage';
import { stopScheduledCleanup } from '../test/upload-cleanup';
import { createVideosTestingModule } from '../test/videos-testing-module';
import { waitUntil } from '../test/wait-until';
import { Video, VideoProcessingStatus } from '../videos/entities/video.entity';
import {
  UPLOAD_EXPIRATION_MS,
  VIDEO_JOBS,
  VIDEO_QUEUES,
} from '../videos/videos.constants';
import { VideoProcessingModule } from './video-processing.module';

describe('UploadCleanupProcessor (integration)', () => {
  let module: TestingModule;
  let dataSource: DataSource;
  let videos: Repository<Video>;
  let storage: StorageService;
  let queue: Queue;
  let s3: S3Client;

  beforeAll(async () => {
    module = await createVideosTestingModule([VideoProcessingModule]);
    dataSource = module.get(DataSource);
    videos = dataSource.getRepository(Video);
    storage = module.get(StorageService, { strict: false });
    queue = module.get(getQueueToken(VIDEO_QUEUES.UPLOAD_CLEANUP), {
      strict: false,
    });
    s3 = createTestS3Client();
    await stopScheduledCleanup(queue);
  }, 30000);

  beforeEach(() => cleanAllTables(dataSource));

  afterAll(async () => {
    await cleanAllTables(dataSource);
    await cleanTestBucket(s3);
    await queue.obliterate({ force: true });
    s3.destroy();
    await module.close();
  });

  async function createVideo(
    status: VideoProcessingStatus,
    ageMs: number,
  ): Promise<Video> {
    const channel = await createTestChannel(dataSource);
    const video = await createTestVideo(dataSource, channel.id, {
      processing_status: status,
      created_at: new Date(Date.now() - ageMs),
    });
    const upload_id = await storage.createMultipartUpload(
      video.original_key,
      'video/mp4',
    );
    await videos.update(video.id, { upload_id });
    return videos.findOneByOrFail({ id: video.id });
  }

  async function runJob(): Promise<void> {
    const job = await queue.add(VIDEO_JOBS.EXPIRE_UPLOADS, {});
    await waitUntil(() => job.isCompleted());
  }

  it('should remove an upload older than 24h from the database and the storage', async () => {
    const stale = await createVideo(
      VideoProcessingStatus.UPLOADING,
      UPLOAD_EXPIRATION_MS + 60_000,
    );

    await runJob();

    await expect(videos.existsBy({ id: stale.id })).resolves.toBe(false);
    await expect(
      storage.listParts(stale.original_key, stale.upload_id!),
    ).rejects.toThrow(StorageUploadNotFoundError);
  });

  it('should keep recent uploads and old videos in any other state', async () => {
    const old = UPLOAD_EXPIRATION_MS * 2;
    const kept = [
      await createVideo(VideoProcessingStatus.UPLOADING, 60_000),
      await createVideo(VideoProcessingStatus.PROCESSING, old),
      await createVideo(VideoProcessingStatus.READY, old),
      await createVideo(VideoProcessingStatus.FAILED, old),
    ];

    await runJob();

    for (const { id, original_key, upload_id } of kept) {
      await expect(videos.existsBy({ id })).resolves.toBe(true);
      await expect(
        storage.listParts(original_key, upload_id!),
      ).resolves.toEqual([]);
      await storage.abortMultipartUpload(original_key, upload_id!);
    }
  });
});
