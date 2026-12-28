import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { ConfigModule } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import storageConfig from '../config/storage.config';
import { StorageModule } from '../storage/storage.module';
import { StorageService } from '../storage/storage.service';
import {
  AAC,
  H264,
  audioInput,
  generateMedia,
  generateMp4,
  videoInput,
} from '../test/media';
import { cleanTestBucket, createTestS3Client } from '../test/storage';
import { InvalidMediaError } from './media.errors';
import { MediaModule } from './media.module';
import { MediaService } from './media.service';

const JPEG_START = 'ffd8';
const JPEG_END = 'ffd9';

describe('MediaService (integration)', () => {
  let module: TestingModule;
  let service: MediaService;
  let storage: StorageService;

  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, load: [storageConfig] }),
        StorageModule,
        MediaModule,
      ],
    }).compile();
    await module.init();
    service = module.get(MediaService);
    storage = module.get(StorageService);
  });

  afterAll(async () => {
    const client = createTestS3Client();
    await cleanTestBucket(client);
    client.destroy();
    await module.close();
  });

  /** Sem extensão, como as chaves reais: o formato vem só do conteúdo. */
  async function upload(body: Buffer): Promise<string> {
    const key = 'media/original';
    await storage.putObject(key, body, 'video/mp4');
    return storage.signGetObject(key, {
      expiresIn: 300,
      endpoint: 'internal',
    });
  }

  async function captureError(promise: Promise<unknown>): Promise<Error> {
    return promise.then(
      () => {
        throw new Error('Expected a rejection');
      },
      (error: Error) => error,
    );
  }

  function expectJpeg(frame: Buffer) {
    expect(frame.subarray(0, 2).toString('hex')).toBe(JPEG_START);
    expect(frame.subarray(-2).toString('hex')).toBe(JPEG_END);
  }

  it('should read the metadata of a 5 second MP4 with audio', async () => {
    const file = generateMp4(5);

    const metadata = await service.probe(await upload(file));

    expect(metadata).toMatchObject({
      width: 320,
      height: 240,
      videoCodec: 'h264',
      audioCodec: 'aac',
      sizeBytes: file.length,
    });
    expect(metadata.durationSeconds).toBeCloseTo(5, 0);
    expect(metadata.bitrate).toBeGreaterThan(0);
  });

  it('should return a null audio codec for a silent video', async () => {
    const url = await upload(generateMedia('mp4', [...videoInput(1), ...H264]));

    await expect(service.probe(url)).resolves.toMatchObject({
      audioCodec: null,
    });
  });

  it('should accept WebM and MOV files', async () => {
    const webm = generateMedia('webm', [
      ...videoInput(1),
      ...audioInput(1),
      ...['-c:v', 'libvpx', '-deadline', 'realtime', '-c:a', 'libopus'],
    ]);
    const mov = generateMedia('mov', [...videoInput(1), ...H264]);

    await expect(service.probe(await upload(webm))).resolves.toMatchObject({
      videoCodec: 'vp8',
      audioCodec: 'opus',
    });
    await expect(service.probe(await upload(mov))).resolves.toMatchObject({
      videoCodec: 'h264',
    });
  });

  it.each<[string, () => Buffer]>([
    ['a text file', () => Buffer.from('not a video')],
    ['an empty file', () => Buffer.alloc(0)],
    [
      'an audio-only file',
      () => generateMedia('mp4', [...audioInput(1), ...AAC]),
    ],
    [
      'an HLS playlist',
      () =>
        Buffer.from(
          '#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXTINF:2,\nfile:///etc/passwd\n#EXT-X-ENDLIST\n',
        ),
    ],
    [
      'a concat list',
      () => Buffer.from("ffconcat version 1.0\nfile '/etc/passwd'\n"),
    ],
    [
      'an MKV with codecs outside WebM',
      () => generateMedia('mkv', [...videoInput(1), ...H264]),
    ],
    ['a truncated MP4', () => generateMp4(1).subarray(0, 3000)],
  ])('should reject %s as invalid media', async (_case, createFile) => {
    const url = await upload(createFile());

    await expect(service.probe(url)).rejects.toThrow(InvalidMediaError);
  });

  it('should extract a JPEG from a 1 second video', async () => {
    const url = await upload(generateMp4(1));

    expectJpeg(await service.extractFrame(url, 1));
  });

  it('should extract a JPEG from a video with a single frame', async () => {
    const url = await upload(
      generateMedia('mp4', [...videoInput(1, 1), ...H264]),
    );

    expectJpeg(await service.extractFrame(url, 1));
  });

  it('should treat a missing object as transient without leaking the URL', async () => {
    const url = await storage.signGetObject('media/missing', {
      expiresIn: 300,
      endpoint: 'internal',
    });

    for (const attempt of [
      () => service.probe(url),
      () => service.extractFrame(url, 1),
    ]) {
      const error = await captureError(attempt());
      expect(error).not.toBeInstanceOf(InvalidMediaError);
      expect(error.message).toContain('404');
      expect(error.message).not.toContain('X-Amz');
    }
  });

  it('should treat a connection cut while reading as transient', async () => {
    const file = generateMp4(2);
    const server: Server = createServer((_request, response) => {
      response.writeHead(200, { 'Content-Length': file.length });
      response.write(file.subarray(0, file.length / 2), () =>
        setTimeout(() => response.destroy(), 50),
      );
    });
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const { port } = server.address() as AddressInfo;

    try {
      const error = await captureError(
        service.probe(`http://127.0.0.1:${port}/original`),
      );
      expect(error).not.toBeInstanceOf(InvalidMediaError);
    } finally {
      server.closeAllConnections();
      server.close();
    }
  });
});
