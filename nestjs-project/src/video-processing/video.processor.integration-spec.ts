import type { S3Client } from '@aws-sdk/client-s3';
import { getQueueToken } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { TestingModule } from '@nestjs/testing';
import type { Job, Queue } from 'bullmq';
import { DataSource, type Repository } from 'typeorm';
import { StorageService } from '../storage/storage.service';
import { cleanAllTables } from '../test/create-test-data-source';
import { createTestChannel, createTestVideo } from '../test/factories';
import { generateMp4 } from '../test/media';
import { cleanTestBucket, createTestS3Client } from '../test/storage';
import { createVideosTestingModule } from '../test/videos-testing-module';
import { waitUntil } from '../test/wait-until';
import {
  Video,
  VideoFailureReason,
  VideoProcessingStatus,
} from '../videos/entities/video.entity';
import type { ProcessVideoJobData } from '../videos/video-uploads.service';
import { VIDEO_JOBS, VIDEO_QUEUES } from '../videos/videos.constants';
import { VideoProcessingModule } from './video-processing.module';
import { VideoProcessor } from './video.processor';

describe('VideoProcessor (integration)', () => {
  let module: TestingModule;
  let dataSource: DataSource;
  let videos: Repository<Video>;
  let storage: StorageService;
  let queue: Queue<ProcessVideoJobData>;
  let processor: VideoProcessor;
  let s3: S3Client;

  beforeAll(async () => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    module = await createVideosTestingModule([VideoProcessingModule]);
    dataSource = module.get(DataSource);
    videos = dataSource.getRepository(Video);
    storage = module.get(StorageService, { strict: false });
    queue = module.get(getQueueToken(VIDEO_QUEUES.PROCESSING), {
      strict: false,
    });
    processor = module.get(VideoProcessor, { strict: false });
    s3 = createTestS3Client();
  }, 30000);

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    await queue.obliterate({ force: true });
  });

  afterAll(async () => {
    await cleanAllTables(dataSource);
    await cleanTestBucket(s3);
    await queue.obliterate({ force: true });
    s3.destroy();
    await module.close();
    jest.restoreAllMocks();
  });

  /** Sem `file`, o original não existe no storage: uma falha transitória que persiste. */
  async function createProcessingVideo(file?: Buffer): Promise<Video> {
    const channel = await createTestChannel(dataSource);
    const video = await createTestVideo(dataSource, channel.id, {
      processing_status: VideoProcessingStatus.PROCESSING,
    });
    if (file) await storage.putObject(video.original_key, file, 'video/mp4');
    return video;
  }

  /** Mesmas opções do produtor, com a espera entre tentativas reduzida. */
  async function enqueue(videoId: string): Promise<Job> {
    return queue.add(
      VIDEO_JOBS.PROCESS,
      { videoId },
      {
        jobId: videoId,
        attempts: 3,
        backoff: { type: 'exponential', delay: 100 },
      },
    );
  }

  const statusOf = async (id: string) =>
    (await videos.findOneByOrFail({ id })).processing_status;

  it('should consume the job and move the video to ready', async () => {
    const { id } = await createProcessingVideo(generateMp4(1));

    const job = await enqueue(id);

    await waitUntil(() => job.isCompleted());
    await expect(statusOf(id)).resolves.toBe(VideoProcessingStatus.READY);
  });

  it('should fail a file that is not a video after a single attempt', async () => {
    const { id, original_key } = await createProcessingVideo(
      Buffer.from('not a video'),
    );

    await enqueue(id);

    await waitUntil(
      async () => (await statusOf(id)) === VideoProcessingStatus.FAILED,
    );
    await expect(videos.findOneByOrFail({ id })).resolves.toMatchObject({
      failure_reason: VideoFailureReason.INVALID_MEDIA,
    });
    await expect(queue.getJob(id)).resolves.toMatchObject({ attemptsMade: 1 });
    await expect(storage.getObjectSize(original_key)).resolves.toBe(11);
  });

  it('should fail after 3 attempts when a transient failure persists', async () => {
    const { id } = await createProcessingVideo();
    const statusAtEachAttempt: Promise<VideoProcessingStatus>[] = [];
    const onActive = () => statusAtEachAttempt.push(statusOf(id));
    processor.worker.on('active', onActive);

    await enqueue(id);

    await waitUntil(
      async () => (await statusOf(id)) === VideoProcessingStatus.FAILED,
    );
    processor.worker.off('active', onActive);
    await expect(videos.findOneByOrFail({ id })).resolves.toMatchObject({
      failure_reason: VideoFailureReason.PROCESSING_ERROR,
    });
    await expect(queue.getJob(id)).resolves.toMatchObject({ attemptsMade: 3 });
    await expect(Promise.all(statusAtEachAttempt)).resolves.toEqual([
      VideoProcessingStatus.PROCESSING,
      VideoProcessingStatus.PROCESSING,
      VideoProcessingStatus.PROCESSING,
    ]);
  });
});
