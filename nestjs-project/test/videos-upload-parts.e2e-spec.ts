import { VideoProcessingStatus } from '../src/videos/entities/video.entity';
import {
  type ErrorBody,
  type SignPartsBody,
  VideosE2eApp,
} from './videos-e2e.helper';

interface ListPartsBody {
  parts: { part_number: number; etag: string; size: number }[];
  part_size: number;
}

describe('videos-upload-parts', () => {
  let e2e: VideosE2eApp;
  let token: string;
  let publicId: string;

  // Sem token, a chamada segue sem o header `Authorization`.
  const signParts = (body: object, accessToken?: string) => {
    const req = e2e.http().post(`/videos/${publicId}/upload/part-urls`);
    if (accessToken) void req.auth(accessToken, { type: 'bearer' });
    return req.send(body);
  };
  const listParts = (accessToken?: string) => {
    const req = e2e.http().get(`/videos/${publicId}/upload/parts`);
    if (accessToken) void req.auth(accessToken, { type: 'bearer' });
    return req;
  };

  beforeAll(async () => {
    e2e = await VideosE2eApp.create();
  });

  beforeEach(async () => {
    await e2e.reset();
    token = await e2e.signIn('dono@example.com');
    publicId = await e2e.initiateUpload(token, 134217728);
  });

  afterAll(async () => {
    await e2e.close();
  });

  // 1. POST /videos/:publicId/upload/part-urls

  it('1.1 assina-as-partes-pedidas', async () => {
    const res = await signParts({ part_numbers: [1, 2] }, token);

    expect(res.status).toBe(200);
    const { parts, expires_in } = res.body as SignPartsBody;
    expect(expires_in).toBe(900);
    expect(parts).toHaveLength(2);
    expect(parts.map((p) => p.part_number)).toEqual([1, 2]);
    expect(parts[0].url).not.toBe(parts[1].url);
    const publicHost = new URL(process.env.STORAGE_PUBLIC_ENDPOINT!).host;
    for (const { url } of parts) {
      expect(new URL(url).host).toBe(publicHost);
    }
  });

  it('1.2 rejeita-lista-de-partes-invalida', async () => {
    const invalidLists = [
      [],
      [1, 1],
      Array.from({ length: 101 }, (_, i) => i + 1),
    ];

    for (const part_numbers of invalidLists) {
      const res = await signParts({ part_numbers }, token);

      expect(res.status).toBe(400);
      expect((res.body as ErrorBody).error).toBe('VALIDATION_ERROR');
    }
  });

  // 2. GET /videos/:publicId/upload/parts

  it('2.1 lista-so-as-partes-enviadas', async () => {
    const before = await listParts(token);

    expect(before.status).toBe(200);
    expect(before.body).toEqual({ parts: [], part_size: 67108864 });

    const sent = await e2e.sendPart(token, publicId, 2, Buffer.alloc(1024));

    expect(sent.status).toBe(200);
    const etag = sent.headers.get('etag');
    expect(etag).toBeTruthy();

    const after = await listParts(token);

    expect(after.status).toBe(200);
    expect((after.body as ListPartsBody).parts).toEqual([
      { part_number: 2, size: 1024, etag },
    ]);
  });

  // 3. Acesso e estado nas duas rotas

  it('3.1 restringe-as-rotas-ao-dono', async () => {
    const otherToken = await e2e.signIn('outro@example.com');

    for (const res of [
      await signParts({ part_numbers: [1] }, otherToken),
      await listParts(otherToken),
    ]) {
      expect(res.status).toBe(404);
      expect((res.body as ErrorBody).error).toBe('VIDEO_NOT_FOUND');
    }

    for (const res of [
      await signParts({ part_numbers: [1] }),
      await listParts(),
    ]) {
      expect(res.status).toBe(401);
    }
  });

  it('3.2 recusa-video-fora-de-uploading', async () => {
    await e2e.videos.update(
      { public_id: publicId },
      { processing_status: VideoProcessingStatus.PROCESSING },
    );

    for (const res of [
      await signParts({ part_numbers: [1] }, token),
      await listParts(token),
    ]) {
      expect(res.status).toBe(409);
      expect((res.body as ErrorBody).error).toBe('VIDEO_NOT_UPLOADING');
    }
  });
});
