import { getQueueToken } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { type ErrorBody, VideosE2eApp } from './videos-e2e.helper';

describe('videos-upload-outcome', () => {
  let e2e: VideosE2eApp;
  let queue: Queue;
  let token: string;
  let publicId: string;

  // Sem token, a chamada segue sem o header `Authorization`.
  const complete = (body: object, accessToken?: string) => {
    const req = e2e.http().post(`/videos/${publicId}/upload/complete`);
    if (accessToken) void req.auth(accessToken, { type: 'bearer' });
    return req.send(body);
  };
  const cancel = (accessToken?: string) => {
    const req = e2e.http().delete(`/videos/${publicId}/upload`);
    if (accessToken) void req.auth(accessToken, { type: 'bearer' });
    return req;
  };
  const findVideo = () => e2e.videos.findOneBy({ public_id: publicId });
  /** Envia a parte única do upload e devolve o body que o conclui. */
  const sendOnlyPart = async () => {
    const sent = await e2e.sendPart(token, publicId, 1, Buffer.alloc(1024));
    expect(sent.status).toBe(200);
    return { parts: [{ part_number: 1, etag: sent.headers.get('etag')! }] };
  };

  beforeAll(async () => {
    e2e = await VideosE2eApp.create();
    queue = e2e.app.get<Queue>(getQueueToken('video-processing'));
  });

  beforeEach(async () => {
    await e2e.reset();
    await queue.obliterate({ force: true });
    token = await e2e.signIn('dono@example.com');
    publicId = await e2e.initiateUpload(token, 1024);
  });

  afterAll(async () => {
    await queue.obliterate({ force: true });
    await e2e.close();
  });

  // 1. POST /videos/:publicId/upload/complete

  it('1.1 conclui-e-aceita-repeticao', async () => {
    const body = await sendOnlyPart();
    const accepted = { public_id: publicId, processing_status: 'processing' };

    const first = await complete(body, token);

    expect(first.status).toBe(202);
    expect(first.body).toEqual(accepted);
    const video = await findVideo();
    expect(video?.processing_status).toBe('processing');

    const second = await complete(body, token);

    expect(second.status).toBe(202);
    expect(second.body).toEqual(accepted);
    const jobs = await queue.getJobs();
    expect(jobs.map((job) => job.id)).toEqual([video!.id]);
    expect(jobs[0].data).toEqual({ videoId: video!.id });
  });

  it('1.2 recusa-etag-divergente', async () => {
    await sendOnlyPart();

    const res = await complete(
      {
        parts: [{ part_number: 1, etag: '"00000000000000000000000000000000"' }],
      },
      token,
    );

    expect(res.status).toBe(422);
    expect((res.body as ErrorBody).error).toBe('INVALID_UPLOAD_PARTS');
    expect((await findVideo())?.processing_status).toBe('uploading');
  });

  it('1.3 aceita-corpo-com-10000-partes', async () => {
    const parts = Array.from({ length: 10000 }, (_, i) => ({
      part_number: i + 1,
      etag: `"${(i + 1).toString(16).padStart(32, '0')}"`,
    }));

    const res = await complete({ parts }, token);

    expect(res.status).toBe(422);
    expect((res.body as ErrorBody).error).toBe('INVALID_UPLOAD_PARTS');
  });

  it('1.4 exige-a-lista-de-partes', async () => {
    const res = await complete({}, token);

    expect(res.status).toBe(400);
    expect((res.body as ErrorBody).error).toBe('VALIDATION_ERROR');
    expect((await findVideo())?.processing_status).toBe('uploading');
  });

  // 2. DELETE /videos/:publicId/upload

  it('2.1 cancela-e-remove-o-rascunho', async () => {
    const cancelled = await cancel(token);

    expect(cancelled.status).toBe(204);
    expect(cancelled.text).toBe('');
    await expect(findVideo()).resolves.toBeNull();

    const parts = await e2e
      .http()
      .get(`/videos/${publicId}/upload/parts`)
      .auth(token, { type: 'bearer' });

    expect(parts.status).toBe(404);
    expect((parts.body as ErrorBody).error).toBe('VIDEO_NOT_FOUND');
  });

  it('2.2 recusa-cancelar-video-em-processamento', async () => {
    const completed = await complete(await sendOnlyPart(), token);
    expect(completed.status).toBe(202);

    const res = await cancel(token);

    expect(res.status).toBe(409);
    expect((res.body as ErrorBody).error).toBe('VIDEO_NOT_UPLOADING');
    expect((await findVideo())?.processing_status).toBe('processing');
  });

  // 3. Acesso nas duas rotas

  it('3.1 restringe-os-desfechos-ao-dono', async () => {
    const validBody = { parts: [{ part_number: 1, etag: '"abc"' }] };

    for (const res of [await complete(validBody), await cancel()]) {
      expect(res.status).toBe(401);
    }

    const otherToken = await e2e.signIn('outro@example.com');
    for (const res of [
      await complete(validBody, otherToken),
      await cancel(otherToken),
    ]) {
      expect(res.status).toBe(404);
      expect((res.body as ErrorBody).error).toBe('VIDEO_NOT_FOUND');
    }
    expect((await findVideo())?.processing_status).toBe('uploading');
  });
});
