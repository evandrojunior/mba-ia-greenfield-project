import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { Channel } from '../channels/entities/channel.entity';
import { VideoNotFoundException } from '../common/exceptions/domain.exception';
import {
  ALL_ENTITIES,
  cleanAllTables,
  createTestDataSource,
} from '../test/create-test-data-source';
import { createTestChannel, createTestVideo } from '../test/factories';
import {
  Video,
  VideoProcessingStatus,
  VideoPublicationStatus,
} from './entities/video.entity';
import * as publicId from './public-id.util';
import { VideosService } from './videos.service';

describe('VideosService (integration)', () => {
  let dataSource: DataSource;
  let service: VideosService;
  let channel: Channel;

  beforeAll(async () => {
    dataSource = createTestDataSource(ALL_ENTITIES);
    await dataSource.initialize();
    service = new VideosService(dataSource.getRepository(Video));
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    channel = await createTestChannel(dataSource);
  });

  afterAll(async () => {
    await cleanAllTables(dataSource);
    await dataSource.destroy();
  });

  it('should store the draft under another public_id when the first is taken', async () => {
    const existing = await createTestVideo(dataSource, channel.id);
    const spy = jest
      .spyOn(publicId, 'generatePublicId')
      .mockReturnValueOnce(existing.public_id);
    const id = randomUUID();

    const video = await service.createDraft({
      id,
      channel_id: channel.id,
      title: 'Férias',
      original_filename: 'Férias.mp4',
      original_key: `videos/${id}/original`,
      upload_id: 'upload-1',
    });

    expect(spy).toHaveBeenCalledTimes(2);
    spy.mockRestore();
    expect(video.public_id).not.toBe(existing.public_id);
    const stored = await dataSource.getRepository(Video).findOneByOrFail({
      id,
    });
    expect(stored).toMatchObject({
      public_id: video.public_id,
      upload_id: 'upload-1',
      processing_status: VideoProcessingStatus.UPLOADING,
      publication_status: VideoPublicationStatus.DRAFT,
    });
    // O objeto devolvido já traz os padrões do banco.
    expect(video.processing_status).toBe(VideoProcessingStatus.UPLOADING);
    expect(video.publication_status).toBe(VideoPublicationStatus.DRAFT);
  });

  it('should resolve the owner through the channel', async () => {
    const { public_id, id } = await createTestVideo(dataSource, channel.id);
    const other = await createTestChannel(dataSource);

    await expect(
      service.findOwned(public_id, channel.user_id),
    ).resolves.toMatchObject({ id, channel: { id: channel.id } });
    await expect(service.findOwned(public_id, other.user_id)).rejects.toThrow(
      VideoNotFoundException,
    );
    await expect(service.findVisible(public_id)).rejects.toThrow(
      VideoNotFoundException,
    );
  });

  it('should show a published video to anonymous callers', async () => {
    const { public_id, id } = await createTestVideo(dataSource, channel.id, {
      publication_status: VideoPublicationStatus.PUBLISHED,
    });

    await expect(service.findVisible(public_id)).resolves.toMatchObject({ id });
  });
});
