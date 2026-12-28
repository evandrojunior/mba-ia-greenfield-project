import { JwtService } from '@nestjs/jwt';
import { randomUUID } from 'node:crypto';
import { Channel } from '../src/channels/entities/channel.entity';
import { createTestVideo } from '../src/test/factories';
import {
  Video,
  VideoFailureReason,
  VideoProcessingStatus,
  VideoPublicationStatus,
} from '../src/videos/entities/video.entity';
import { type ErrorBody, VideosE2eApp } from './videos-e2e.helper';

const OWNER_EMAIL = 'dono@example.com';
const { UPLOADING, PROCESSING, READY, FAILED } = VideoProcessingStatus;
const URL_ROUTES = ['/stream-url', '/download-url', '/thumbnail-url'];
const ALL_ROUTES = ['', ...URL_ROUTES];

interface MediaUrlBody {
  url: string;
  expires_in: number;
}

describe('videos-delivery', () => {
  let e2e: VideosE2eApp;
  let token: string;
  let channel: Channel;

  // Sem token, a chamada segue sem o header `Authorization`.
  const get = (publicId: string, route = '', accessToken?: string) => {
    const req = e2e.http().get(`/videos/${publicId}${route}`);
    if (accessToken) void req.auth(accessToken, { type: 'bearer' });
    return req;
  };

  const insertVideo = (
    processing_status: VideoProcessingStatus,
    publication_status = VideoPublicationStatus.DRAFT,
  ): Promise<Video> => {
    const id = randomUUID();
    return createTestVideo(e2e.dataSource, channel.id, {
      id,
      processing_status,
      publication_status,
      upload_id: 'upload-secreto',
      ...(processing_status === READY && {
        thumbnail_key: `videos/${id}/thumbnail.jpg`,
        duration_seconds: 12.5,
        width: 1920,
        height: 1080,
        video_codec: 'h264',
        audio_codec: 'aac',
        bitrate: 5000000,
        size_bytes: 7812500,
      }),
      ...(processing_status === FAILED && {
        failure_reason: VideoFailureReason.INVALID_MEDIA,
      }),
    });
  };

  beforeAll(async () => {
    e2e = await VideosE2eApp.create();
  });

  beforeEach(async () => {
    await e2e.reset();
    token = await e2e.signIn(OWNER_EMAIL);
    channel = await e2e.dataSource.getRepository(Channel).findOneOrFail({
      where: { user: { email: OWNER_EMAIL } },
      relations: ['user'],
    });
  });

  afterAll(async () => {
    await e2e.close();
  });

  // 1. GET /videos/:publicId

  it('1.1 dono-consulta-em-qualquer-estado', async () => {
    const bodies = new Map<VideoProcessingStatus, Record<string, unknown>>();
    for (const status of [UPLOADING, PROCESSING, READY, FAILED]) {
      const { public_id } = await insertVideo(status);

      const res = await get(public_id, '', token);

      expect(res.status).toBe(200);
      const body = res.body as Record<string, unknown>;
      expect(body.public_id).toBe(public_id);
      expect(body.processing_status).toBe(status);
      expect(Object.keys(body).sort()).toEqual(
        [
          'public_id',
          'title',
          'processing_status',
          'publication_status',
          'failure_reason',
          'duration_seconds',
          'width',
          'height',
          'video_codec',
          'audio_codec',
          'bitrate',
          'size_bytes',
          'created_at',
        ].sort(),
      );
      bodies.set(status, body);
    }

    const ready = bodies.get(READY)!;
    expect(typeof ready.duration_seconds).toBe('number');
    expect(typeof ready.bitrate).toBe('number');
    expect(typeof ready.size_bytes).toBe('number');
    expect(bodies.get(FAILED)!.failure_reason).toBe('INVALID_MEDIA');
  });

  // 2. GET /videos/:publicId/stream-url

  it('2.1 recusa-video-ainda-em-processamento', async () => {
    const { public_id } = await insertVideo(PROCESSING);

    const res = await get(public_id, '/stream-url', token);

    expect(res.status).toBe(409);
    expect((res.body as ErrorBody).error).toBe('VIDEO_NOT_READY');
  });

  it('2.2 emite-url-de-streaming', async () => {
    const { public_id } = await insertVideo(READY);

    const res = await get(public_id, '/stream-url', token);

    expect(res.status).toBe(200);
    const { url, expires_in } = res.body as MediaUrlBody;
    expect(expires_in).toBe(3600);
    expect(url).toMatch(/^https?:\/\//);
    expect(new URL(url).host).toBe(
      new URL(process.env.STORAGE_PUBLIC_ENDPOINT!).host,
    );
  });

  // 3. Acesso nas quatro rotas

  it('3.1 esconde-rascunho-de-quem-nao-e-dono', async () => {
    const { public_id } = await insertVideo(READY);
    const otherToken = await e2e.signIn('outro@example.com');
    let draftBody: unknown;

    for (const accessToken of [undefined, otherToken]) {
      for (const route of ALL_ROUTES) {
        const res = await get(public_id, route, accessToken);

        expect(res.status).toBe(404);
        expect((res.body as ErrorBody).error).toBe('VIDEO_NOT_FOUND');
        draftBody ??= res.body;
      }
    }

    const missing = await get('inexistente');

    expect(missing.status).toBe(404);
    expect(missing.body).toEqual(draftBody);
  });

  it('3.2 abre-video-publicado-a-anonimos', async () => {
    const { public_id } = await insertVideo(
      READY,
      VideoPublicationStatus.PUBLISHED,
    );

    for (const route of ALL_ROUTES) {
      const res = await get(public_id, route);

      expect(res.status).toBe(200);
      if (URL_ROUTES.includes(route)) {
        const body = res.body as MediaUrlBody;
        expect(body.url).toMatch(/^https?:\/\//);
        expect(body.expires_in).toBe(3600);
      }
    }
  });

  it('3.3 recusa-token-expirado', async () => {
    const { public_id } = await insertVideo(
      READY,
      VideoPublicationStatus.PUBLISHED,
    );
    const expired = await e2e.app
      .get(JwtService)
      .signAsync(
        { sub: channel.user_id, email: OWNER_EMAIL },
        { expiresIn: -60 },
      );

    for (const route of ALL_ROUTES) {
      expect((await get(public_id, route, expired)).status).toBe(401);
      // A mesma chamada sem token é atendida.
      expect((await get(public_id, route)).status).toBe(200);
    }
  });
});
