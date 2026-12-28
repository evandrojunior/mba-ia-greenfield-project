import type { S3Client } from '@aws-sdk/client-s3';
import type { TestingModule } from '@nestjs/testing';
import { DataSource, Repository } from 'typeorm';
import { Channel } from '../channels/entities/channel.entity';
import { VideoNotUploadingException } from '../common/exceptions/domain.exception';
import { StorageUploadNotFoundError } from '../storage/storage.errors';
import { StorageService } from '../storage/storage.service';
import { cleanAllTables } from '../test/create-test-data-source';
import { createTestChannel } from '../test/factories';
import { cleanTestBucket, createTestS3Client, putPart } from '../test/storage';
import { createVideosTestingModule } from '../test/videos-testing-module';
import {
  Video,
  VideoProcessingStatus,
  VideoPublicationStatus,
} from './entities/video.entity';
import { VideoUploadsService } from './video-uploads.service';
import { VideosService } from './videos.service';

describe('VideoUploadsService (integration)', () => {
  let module: TestingModule;
  let dataSource: DataSource;
  let videos: Repository<Video>;
  let service: VideoUploadsService;
  let storage: StorageService;
  let s3: S3Client;
  let channel: Channel;

  beforeAll(async () => {
    module = await createVideosTestingModule();
    dataSource = module.get(DataSource);
    videos = dataSource.getRepository(Video);
    service = module.get(VideoUploadsService, { strict: false });
    storage = module.get(StorageService, { strict: false });
    s3 = createTestS3Client();
  }, 30000);

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    channel = await createTestChannel(dataSource);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    await cleanAllTables(dataSource);
    await cleanTestBucket(s3);
    s3.destroy();
    await module.close();
  });

  const initiate = async (size = 1000): Promise<Video> => {
    const { video } = await service.initiate(channel.user_id, {
      filename: 'férias.mp4',
      contentType: 'video/mp4',
      size,
    });
    return videos.findOneByOrFail({ id: video.id });
  };

  const sendPart = async (video: Video, partNumber: number, body: string) => {
    const [{ url }] = await service.signParts(
      channel.user_id,
      video.public_id,
      [partNumber],
    );
    return putPart(url, Buffer.from(body));
  };

  describe('iniciação e partes', () => {
    it('should store an uploading draft for a 10 GiB file', async () => {
      const { video, partCount } = await service.initiate(channel.user_id, {
        filename: 'férias.mp4',
        contentType: 'video/mp4',
        size: 10_737_418_240,
      });

      expect(partCount).toBe(160);
      const stored = await videos.findOneByOrFail({ id: video.id });
      expect(stored).toMatchObject({
        channel_id: channel.id,
        title: 'férias',
        original_filename: 'férias.mp4',
        original_key: `videos/${video.id}/original`,
        processing_status: VideoProcessingStatus.UPLOADING,
        publication_status: VideoPublicationStatus.DRAFT,
      });
      await expect(
        storage.listParts(stored.original_key, stored.upload_id!),
      ).resolves.toEqual([]);
    });

    it('should leave no open upload when the draft cannot be stored', async () => {
      const opened = jest.spyOn(storage, 'createMultipartUpload');
      const failure = new Error('insert failed');
      jest
        .spyOn(module.get(VideosService, { strict: false }), 'createDraft')
        .mockRejectedValueOnce(failure);

      await expect(initiate()).rejects.toBe(failure);

      const [key] = opened.mock.calls[0];
      const uploadId = (await opened.mock.results[0].value) as string;
      await expect(storage.listParts(key, uploadId)).rejects.toBeInstanceOf(
        StorageUploadNotFoundError,
      );
      await expect(videos.count()).resolves.toBe(0);
    });

    it('should list exactly the parts already sent', async () => {
      const video = await initiate();
      const etag1 = await sendPart(video, 1, 'um');
      const etag3 = await sendPart(video, 3, 'tres');

      await expect(
        service.listParts(channel.user_id, video.public_id),
      ).resolves.toEqual([
        { partNumber: 1, etag: etag1, size: 2 },
        { partNumber: 3, etag: etag3, size: 4 },
      ]);
    });

    it('should refuse to sign parts of a video that left uploading', async () => {
      const video = await initiate();
      await videos.update(video.id, {
        processing_status: VideoProcessingStatus.PROCESSING,
      });

      await expect(
        service.signParts(channel.user_id, video.public_id, [1]),
      ).rejects.toThrow(VideoNotUploadingException);
    });
  });
});
