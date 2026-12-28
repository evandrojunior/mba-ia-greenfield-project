import { Channel } from '../src/channels/entities/channel.entity';
import {
  type ErrorBody,
  type InitiateBody,
  VideosE2eApp,
} from './videos-e2e.helper';

const OWNER_EMAIL = 'dono@example.com';

describe('videos-initiate-upload', () => {
  let e2e: VideosE2eApp;
  let token: string;

  const validBody = {
    filename: 'aula.mp4',
    content_type: 'video/mp4',
    size: 1048576,
  };

  const initiate = (body: object) =>
    e2e.http().post('/videos').auth(token, { type: 'bearer' }).send(body);

  beforeAll(async () => {
    e2e = await VideosE2eApp.create();
  });

  beforeEach(async () => {
    await e2e.reset();
    token = await e2e.signIn(OWNER_EMAIL);
  });

  afterAll(async () => {
    await e2e.close();
  });

  // 1. POST /videos

  it('1.1 inicia-upload-e-cria-rascunho', async () => {
    const res = await initiate(validBody);

    expect(res.status).toBe(201);
    const body = res.body as InitiateBody;
    expect(body.public_id).toMatch(/^[A-Za-z0-9_-]{11}$/);
    expect(body.title).toBe('aula');
    expect(body.processing_status).toBe('uploading');
    expect(body.publication_status).toBe('draft');
    expect(body.part_size).toBe(67108864);
    expect(body.part_count).toBe(1);
    expect(Object.keys(body).sort()).toEqual(
      [
        'public_id',
        'title',
        'processing_status',
        'publication_status',
        'part_size',
        'part_count',
      ].sort(),
    );

    const stored = await e2e.videos.findBy({ public_id: body.public_id });
    expect(stored).toHaveLength(1);
    const channel = await e2e.dataSource
      .getRepository(Channel)
      .findOneOrFail({ where: { user: { email: OWNER_EMAIL } } });
    expect(stored[0]).toMatchObject({
      channel_id: channel.id,
      processing_status: 'uploading',
      publication_status: 'draft',
    });
  });

  it('1.2 rejeita-formato-fora-da-lista', async () => {
    const res = await initiate({
      ...validBody,
      content_type: 'video/x-matroska',
    });

    expect(res.status).toBe(400);
    expect((res.body as ErrorBody).error).toBe('VALIDATION_ERROR');
    await expect(e2e.videos.count()).resolves.toBe(0);
  });

  it('1.3 aplica-limite-de-10-gib', async () => {
    const above = await initiate({ ...validBody, size: 10737418241 });

    expect(above.status).toBe(400);
    expect((above.body as ErrorBody).error).toBe('VALIDATION_ERROR');

    const atLimit = await initiate({ ...validBody, size: 10737418240 });

    expect(atLimit.status).toBe(201);
    expect((atLimit.body as InitiateBody).part_count).toBe(160);
  });

  it('1.4 exige-autenticacao', async () => {
    const res = await e2e.http().post('/videos').send(validBody);

    expect(res.status).toBe(401);
    await expect(e2e.videos.count()).resolves.toBe(0);
  });

  it('1.5 nao-aplica-limite-de-requisicoes', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) {
      statuses.push((await initiate(validBody)).status);
    }

    expect(statuses).toEqual(Array(11).fill(201));
  });
});
