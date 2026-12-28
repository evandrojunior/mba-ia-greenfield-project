import type { S3Client } from '@aws-sdk/client-s3';
import type { TestingModule } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { Channel } from '../channels/entities/channel.entity';
import { VideoNotFoundException } from '../common/exceptions/domain.exception';
import { StorageService } from '../storage/storage.service';
import { cleanAllTables } from '../test/create-test-data-source';
import { createTestChannel, createTestVideo } from '../test/factories';
import { cleanTestBucket, createTestS3Client } from '../test/storage';
import { createVideosTestingModule } from '../test/videos-testing-module';
import { Video, VideoProcessingStatus } from './entities/video.entity';
import { VideoDeliveryService } from './video-delivery.service';

const FILENAME = 'férias "2026".mp4';

describe('VideoDeliveryService (integration)', () => {
  let module: TestingModule;
  let dataSource: DataSource;
  let storage: StorageService;
  let service: VideoDeliveryService;
  let s3: S3Client;
  let channel: Channel;
  let video: Video;

  beforeAll(async () => {
    module = await createVideosTestingModule();
    dataSource = module.get(DataSource);
    storage = module.get(StorageService, { strict: false });
    service = module.get(VideoDeliveryService, { strict: false });
    s3 = createTestS3Client();
  }, 30000);

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    channel = await createTestChannel(dataSource);
    const id = randomUUID();
    video = await createTestVideo(dataSource, channel.id, {
      id,
      original_filename: FILENAME,
      processing_status: VideoProcessingStatus.READY,
      thumbnail_key: `videos/${id}/thumbnail.jpg`,
    });
    await storage.putObject(
      video.original_key,
      Buffer.alloc(500, 'v'),
      'video/mp4',
    );
    await storage.putObject(
      video.thumbnail_key!,
      Buffer.from('jpeg'),
      'image/jpeg',
    );
  });

  afterAll(async () => {
    await cleanAllTables(dataSource);
    await cleanTestBucket(s3);
    s3.destroy();
    await module.close();
  });

  it('should emit a streaming URL that serves ranges', async () => {
    const url = await service.getStreamUrl(video.public_id, channel.user_id);

    const response = await fetch(url, { headers: { Range: 'bytes=0-99' } });

    expect(response.status).toBe(206);
    expect((await response.arrayBuffer()).byteLength).toBe(100);
    expect(response.headers.get('content-type')).toBe('video/mp4');
    expect(response.headers.get('content-disposition')).toBeNull();
  });

  it('should emit a download URL that keeps the original file name', async () => {
    const url = await service.getDownloadUrl(video.public_id, channel.user_id);

    const response = await fetch(url);

    expect(response.status).toBe(200);
    await response.arrayBuffer();
    const disposition = response.headers.get('content-disposition')!;
    expect(disposition).toMatch(/^attachment;/);
    const encoded = /filename\*=UTF-8''(.+)$/.exec(disposition)![1];
    expect(decodeURIComponent(encoded)).toBe(FILENAME);
  });

  it('should emit a thumbnail URL that serves the JPEG', async () => {
    const url = await service.getThumbnailUrl(video.public_id, channel.user_id);

    const response = await fetch(url);

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('image/jpeg');
    await expect(response.text()).resolves.toBe('jpeg');
  });

  it('should answer VIDEO_NOT_FOUND to a non-owner of a draft still in processing', async () => {
    const processing = await createTestVideo(dataSource, channel.id, {
      processing_status: VideoProcessingStatus.PROCESSING,
    });
    const other = await createTestChannel(dataSource);

    for (const userId of [other.user_id, undefined]) {
      await expect(
        service.getStreamUrl(processing.public_id, userId),
      ).rejects.toThrow(VideoNotFoundException);
    }
  });
});
