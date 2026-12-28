import { randomUUID } from 'node:crypto';
import { DataSource, QueryFailedError, Repository } from 'typeorm';
import { Channel } from '../../channels/entities/channel.entity';
import {
  ALL_ENTITIES,
  cleanAllTables,
  createTestDataSource,
} from '../../test/create-test-data-source';
import {
  buildTestVideo,
  createTestChannel,
  createTestVideo,
} from '../../test/factories';
import {
  Video,
  VideoProcessingStatus,
  VideoPublicationStatus,
} from './video.entity';

describe('Video entity (integration)', () => {
  let dataSource: DataSource;
  let videos: Repository<Video>;
  let channel: Channel;

  beforeAll(async () => {
    dataSource = createTestDataSource(ALL_ENTITIES);
    await dataSource.initialize();
    videos = dataSource.getRepository(Video);
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    channel = await createTestChannel(dataSource);
  });

  afterAll(async () => {
    await cleanAllTables(dataSource);
    await dataSource.destroy();
  });

  it('should start as an uploading draft with no media data', async () => {
    const video = await createTestVideo(dataSource, channel.id);

    expect(video).toMatchObject({
      processing_status: VideoProcessingStatus.UPLOADING,
      publication_status: VideoPublicationStatus.DRAFT,
      failure_reason: null,
      upload_id: null,
      thumbnail_key: null,
      duration_seconds: null,
      width: null,
      height: null,
      video_codec: null,
      audio_codec: null,
      bitrate: null,
      size_bytes: null,
    });
    expect(video.created_at).toBeInstanceOf(Date);
    expect(video.updated_at).toBeInstanceOf(Date);
  });

  it('should reject a repeated public_id', async () => {
    const { public_id } = await createTestVideo(dataSource, channel.id);

    await expect(
      createTestVideo(dataSource, channel.id, { public_id }),
    ).rejects.toMatchObject({ code: '23505' });
  });

  it('should reject a channel that does not exist', async () => {
    await expect(
      createTestVideo(dataSource, randomUUID()),
    ).rejects.toMatchObject({ code: '23503' });
  });

  it.each(['processing_status', 'publication_status'])(
    'should reject an unknown value for %s',
    async (column) => {
      await expect(
        videos.insert(buildTestVideo(channel.id, { [column]: 'desconhecido' })),
      ).rejects.toThrow(QueryFailedError);
    },
  );

  it('should store and read bigint columns as number without loss', async () => {
    const { id } = await createTestVideo(dataSource, channel.id, {
      size_bytes: 10_737_418_240,
      bitrate: 25_000_000,
    });

    const video = await videos.findOneByOrFail({ id });

    expect(video.size_bytes).toBe(10_737_418_240);
    expect(video.bitrate).toBe(25_000_000);
  });

  it('should load the relation from both sides', async () => {
    const { id } = await createTestVideo(dataSource, channel.id);

    const video = await videos.findOneOrFail({
      where: { id },
      relations: ['channel'],
    });
    const owner = await dataSource.getRepository(Channel).findOneOrFail({
      where: { id: channel.id },
      relations: ['videos'],
    });

    expect(video.channel.id).toBe(channel.id);
    expect(owner.videos.map((v) => v.id)).toEqual([id]);
  });
});
