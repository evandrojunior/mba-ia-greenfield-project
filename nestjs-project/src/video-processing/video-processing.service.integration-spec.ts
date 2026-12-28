import type { S3Client } from '@aws-sdk/client-s3';
import type { TestingModule } from '@nestjs/testing';
import { DataSource, type Repository } from 'typeorm';
import { InvalidMediaError } from '../media/media.errors';
import { StorageService } from '../storage/storage.service';
import { cleanAllTables } from '../test/create-test-data-source';
import { createTestChannel, createTestVideo } from '../test/factories';
import { generateMp4 } from '../test/media';
import { cleanTestBucket, createTestS3Client } from '../test/storage';
import { createVideosTestingModule } from '../test/videos-testing-module';
import {
  Video,
  VideoFailureReason,
  VideoProcessingStatus,
  VideoPublicationStatus,
} from '../videos/entities/video.entity';
import { VideoProcessingModule } from './video-processing.module';
import { VideoProcessingService } from './video-processing.service';

describe('VideoProcessingService (integration)', () => {
  let module: TestingModule;
  let dataSource: DataSource;
  let videos: Repository<Video>;
  let service: VideoProcessingService;
  let storage: StorageService;
  let s3: S3Client;
  const mp4 = generateMp4(5);

  beforeAll(async () => {
    module = await createVideosTestingModule([VideoProcessingModule]);
    dataSource = module.get(DataSource);
    videos = dataSource.getRepository(Video);
    service = module.get(VideoProcessingService, { strict: false });
    storage = module.get(StorageService, { strict: false });
    s3 = createTestS3Client();
  }, 30000);

  beforeEach(() => cleanAllTables(dataSource));

  afterAll(async () => {
    await cleanAllTables(dataSource);
    await cleanTestBucket(s3);
    s3.destroy();
    await module.close();
  });

  async function createProcessingVideo(
    file: Buffer,
    overrides: Partial<Video> = {},
  ): Promise<Video> {
    const channel = await createTestChannel(dataSource);
    const video = await createTestVideo(dataSource, channel.id, {
      processing_status: VideoProcessingStatus.PROCESSING,
      ...overrides,
    });
    await storage.putObject(video.original_key, file, 'video/mp4');
    return video;
  }

  it('should move a valid video to ready with its metadata and thumbnail', async () => {
    const { id } = await createProcessingVideo(mp4);

    await service.process(id);

    const video = await videos.findOneByOrFail({ id });
    expect(video).toMatchObject({
      processing_status: VideoProcessingStatus.READY,
      publication_status: VideoPublicationStatus.DRAFT,
      failure_reason: null,
      thumbnail_key: `videos/${id}/thumbnail.jpg`,
      width: 320,
      height: 240,
      video_codec: 'h264',
      audio_codec: 'aac',
      size_bytes: mp4.length,
    });
    expect(video.duration_seconds).toBeCloseTo(5, 0);
    expect(video.bitrate).toBeGreaterThan(0);
    await expect(
      storage.getObjectSize(`videos/${id}/thumbnail.jpg`),
    ).resolves.toBeGreaterThan(0);
  });

  it('should keep a published video published', async () => {
    const { id } = await createProcessingVideo(mp4, {
      publication_status: VideoPublicationStatus.PUBLISHED,
    });

    await service.process(id);

    await expect(videos.findOneByOrFail({ id })).resolves.toMatchObject({
      processing_status: VideoProcessingStatus.READY,
      publication_status: VideoPublicationStatus.PUBLISHED,
    });
  });

  it('should not change a video that is already ready', async () => {
    const { id } = await createProcessingVideo(mp4);
    await service.process(id);
    const ready = await videos.findOneByOrFail({ id });

    await service.process(id);
    await service.markFailed(id, VideoFailureReason.PROCESSING_ERROR);

    await expect(videos.findOneByOrFail({ id })).resolves.toEqual(ready);
  });

  it('should reject a file that is not a video and leave the state to the job', async () => {
    const { id } = await createProcessingVideo(Buffer.from('not a video'));

    await expect(service.process(id)).rejects.toThrow(InvalidMediaError);

    await expect(videos.findOneByOrFail({ id })).resolves.toMatchObject({
      processing_status: VideoProcessingStatus.PROCESSING,
      thumbnail_key: null,
    });
  });
});
