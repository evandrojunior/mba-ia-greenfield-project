import type { S3Client } from '@aws-sdk/client-s3';
import { getQueueToken } from '@nestjs/bullmq';
import { Test, type TestingModule } from '@nestjs/testing';
import { type Queue, UnrecoverableError, Worker } from 'bullmq';
import { type Server, type Socket, connect, createServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { DataSource, Repository } from 'typeorm';
import { Channel } from '../channels/entities/channel.entity';
import {
  FileTooLargeException,
  InvalidUploadPartsException,
  QueueUnavailableException,
  VideoNotFoundException,
  VideoNotUploadingException,
} from '../common/exceptions/domain.exception';
import queueConfig from '../config/queue.config';
import { CoreModule } from '../core/core.module';
import { StorageUploadNotFoundError } from '../storage/storage.errors';
import { StorageService } from '../storage/storage.service';
import { cleanAllTables } from '../test/create-test-data-source';
import { createTestChannel } from '../test/factories';
import { cleanTestBucket, createTestS3Client, putPart } from '../test/storage';
import { UsersModule } from '../users/users.module';
import { createVideosTestingModule } from '../test/videos-testing-module';
import { waitUntil } from '../test/wait-until';
import {
  Video,
  VideoProcessingStatus,
  VideoPublicationStatus,
} from './entities/video.entity';
import { VideoUploadsService } from './video-uploads.service';
import { VideosModule } from './videos.module';
import { VideosService } from './videos.service';

describe('VideoUploadsService (integration)', () => {
  let module: TestingModule;
  let dataSource: DataSource;
  let videos: Repository<Video>;
  let service: VideoUploadsService;
  let storage: StorageService;
  let queue: Queue;
  let s3: S3Client;
  let channel: Channel;

  beforeAll(async () => {
    module = await createVideosTestingModule();
    dataSource = module.get(DataSource);
    videos = dataSource.getRepository(Video);
    service = module.get(VideoUploadsService, { strict: false });
    storage = module.get(StorageService, { strict: false });
    queue = module.get<Queue>(getQueueToken('video-processing'), {
      strict: false,
    });
    s3 = createTestS3Client();
  }, 30000);

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    await queue.obliterate({ force: true });
    channel = await createTestChannel(dataSource);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    await cleanAllTables(dataSource);
    await cleanTestBucket(s3);
    await queue.obliterate({ force: true });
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

  describe('conclusão', () => {
    const initiateAndSend = async () => {
      const video = await initiate();
      const etag = await sendPart(video, 1, 'conteudo');
      const complete = (target = service) =>
        target.complete(channel.user_id, video.public_id, [
          { partNumber: 1, etag },
        ]);
      return { video, complete };
    };
    /** Falha definitiva, como a de um worker que não conseguiu gravar `failed` no banco. */
    const failJob = async (id: string) => {
      const { host, port, prefix } = queueConfig();
      const worker = new Worker(
        queue.name,
        () => Promise.reject(new UnrecoverableError('simulated')),
        { connection: { host, port }, prefix },
      );
      await waitUntil(async () => (await queue.getJobState(id)) === 'failed');
      await worker.close();
    };
    const jobIds = async () => (await queue.getJobs()).map((job) => job.id);
    const statusOf = async (video: Video) =>
      (await videos.findOneByOrFail({ id: video.id })).processing_status;

    it('should move the video to processing and create the job', async () => {
      const { video, complete } = await initiateAndSend();

      const result = await complete();

      expect(result.processing_status).toBe(VideoProcessingStatus.PROCESSING);
      await expect(statusOf(video)).resolves.toBe('processing');
      await expect(storage.getObjectSize(video.original_key)).resolves.toBe(8);
      const [job] = await queue.getJobs();
      expect(job).toMatchObject({
        name: 'process',
        id: video.id,
        data: { videoId: video.id },
        opts: { attempts: 3, backoff: { type: 'exponential', delay: 30_000 } },
      });
    });

    it('should create a single job when repeated', async () => {
      const { video, complete } = await initiateAndSend();

      await complete();
      await complete();

      await expect(jobIds()).resolves.toEqual([video.id]);
    });

    it('should create a single job when called concurrently', async () => {
      for (let round = 0; round < 10; round++) {
        await queue.obliterate({ force: true });
        const { video, complete } = await initiateAndSend();

        const results = await Promise.all([complete(), complete(), complete()]);

        expect(results.map((r) => r.processing_status)).toEqual(
          Array(3).fill('processing'),
        );
        await expect(jobIds()).resolves.toEqual([video.id]);
      }
    });

    it('should enqueue again when the job failed but the video is still processing', async () => {
      const { video, complete } = await initiateAndSend();
      await complete();
      await failJob(video.id);

      await complete();

      const job = await queue.getJob(video.id);
      await expect(job!.isWaiting()).resolves.toBe(true);
      // Sem zerar, a primeira falha passageira já seria definitiva.
      expect(job!.attemptsMade).toBe(0);
    });

    it('should delete an object above the limit and fail the video', async () => {
      const { video, complete } = await initiateAndSend();
      jest
        .spyOn(storage, 'getObjectSize')
        .mockResolvedValueOnce(10_737_418_241);

      await expect(complete()).rejects.toThrow(FileTooLargeException);

      await expect(
        videos.findOneByOrFail({ id: video.id }),
      ).resolves.toMatchObject({
        processing_status: 'failed',
        failure_reason: 'FILE_TOO_LARGE',
      });
      await expect(
        storage.getObjectSize(video.original_key),
      ).resolves.toBeNull();
      await expect(jobIds()).resolves.toEqual([]);
    });

    it('should keep the video uploading when an etag diverges', async () => {
      const { video } = await initiateAndSend();

      await expect(
        service.complete(channel.user_id, video.public_id, [
          { partNumber: 1, etag: '"00000000000000000000000000000000"' },
        ]),
      ).rejects.toThrow(InvalidUploadPartsException);

      await expect(statusOf(video)).resolves.toBe('uploading');
      await expect(jobIds()).resolves.toEqual([]);
    });

    describe('com a fila fora do ar', () => {
      const { host, port } = queueConfig();
      const sockets = new Set<Socket>();
      let proxy: Server;
      let proxyPort: number;
      let behindProxy: TestingModule;

      // Redis real atrás de um proxy TCP, para derrubar e devolver a conexão no meio do teste.
      const startProxy = async (listenPort: number) => {
        proxy = createServer((client) => {
          const upstream = connect(port, host);
          for (const socket of [client, upstream]) {
            sockets.add(socket);
            socket.on('error', () => undefined);
            socket.on('close', () => sockets.delete(socket));
          }
          client.pipe(upstream).pipe(client);
        });
        await new Promise<void>((resolve) =>
          proxy.listen(listenPort, '127.0.0.1', resolve),
        );
        proxyPort = (proxy.address() as AddressInfo).port;
      };
      const stopProxy = async () => {
        const closed = new Promise((resolve) => proxy.close(resolve));
        sockets.forEach((socket) => socket.destroy());
        await closed;
      };

      beforeEach(async () => {
        await startProxy(0);
        behindProxy = await Test.createTestingModule({
          imports: [CoreModule, UsersModule, VideosModule],
        })
          .overrideProvider(queueConfig.KEY)
          .useValue({ ...queueConfig(), host: '127.0.0.1', port: proxyPort })
          .compile();
        behindProxy.useLogger(false);
        await behindProxy.init();
        // Sem ouvinte, o BullMQ escreve cada falha de reconexão no console.
        behindProxy
          .get<Queue>(getQueueToken('video-processing'), { strict: false })
          .on('error', () => undefined);
      }, 30000);

      afterEach(async () => {
        await behindProxy.close();
        await stopProxy();
      });

      it('should fail with QUEUE_UNAVAILABLE and enqueue when repeated after the queue is back', async () => {
        const target = behindProxy.get(VideoUploadsService, { strict: false });
        const targetQueue = behindProxy.get<Queue>(
          getQueueToken('video-processing'),
          { strict: false },
        );
        await targetQueue.waitUntilReady();
        const { video, complete } = await initiateAndSend();
        await stopProxy();

        await expect(complete(target)).rejects.toThrow(
          QueueUnavailableException,
        );
        await expect(statusOf(video)).resolves.toBe('processing');
        await expect(jobIds()).resolves.toEqual([]);

        await startProxy(proxyPort);
        let attempts = 0;
        for (;;) {
          try {
            await complete(target);
            break;
          } catch (error) {
            if (++attempts > 50) throw error;
            await new Promise((resolve) => setTimeout(resolve, 100));
          }
        }
        await expect(jobIds()).resolves.toEqual([video.id]);
      }, 30000);
    });
  });

  describe('cancelamento e expiração', () => {
    const expectGone = async (video: Video) => {
      await expect(videos.existsBy({ id: video.id })).resolves.toBe(false);
      await expect(
        storage.getObjectSize(video.original_key),
      ).resolves.toBeNull();
      await expect(
        storage.listParts(video.original_key, video.upload_id!),
      ).rejects.toBeInstanceOf(StorageUploadNotFoundError);
    };

    it('should remove the row and the upload', async () => {
      const video = await initiate();
      await sendPart(video, 1, 'um');

      await service.cancel(channel.user_id, video.public_id);

      await expectGone(video);
    });

    it('should refuse to cancel a video in processing and keep it', async () => {
      const video = await initiate();
      const etag = await sendPart(video, 1, 'um');
      await service.complete(channel.user_id, video.public_id, [
        { partNumber: 1, etag },
      ]);

      await expect(
        service.cancel(channel.user_id, video.public_id),
      ).rejects.toThrow(VideoNotUploadingException);

      await expect(videos.existsBy({ id: video.id })).resolves.toBe(true);
      await expect(storage.getObjectSize(video.original_key)).resolves.toBe(2);
    });

    it('should expire an upload started 25h ago and keep one started 23h ago', async () => {
      const [stale, recent] = [await initiate(), await initiate()];
      const startedAgo = (video: Video, hours: number) =>
        dataSource.query(
          `UPDATE videos SET created_at = now() - $2 * interval '1 hour' WHERE id = $1`,
          [video.id, hours],
        );
      await startedAgo(stale, 25);
      await startedAgo(recent, 23);

      await service.expireStaleUploads();

      await expectGone(stale);
      await expect(
        service.listParts(channel.user_id, recent.public_id),
      ).resolves.toEqual([]);
    });

    it.each([
      [
        'cancelling again',
        (video: Video) => service.cancel(channel.user_id, video.public_id),
      ],
      ['the periodic cleanup', () => service.expireStaleUploads()],
    ])(
      'should keep the row when the storage fails, so that %s removes everything',
      async (_retry, retry) => {
        const video = await initiate();
        const etag = await sendPart(video, 1, 'um');
        // Conclusão interrompida depois da montagem: há objeto, e o vídeo segue em `uploading`.
        await storage.completeMultipartUpload(
          video.original_key,
          video.upload_id!,
          [{ partNumber: 1, etag }],
        );
        await dataSource.query(
          `UPDATE videos SET created_at = now() - interval '25 hours' WHERE id = $1`,
          [video.id],
        );
        jest
          .spyOn(storage, 'deleteObject')
          .mockRejectedValueOnce(new Error('storage down'));

        await expect(
          service.cancel(channel.user_id, video.public_id),
        ).rejects.toThrow('storage down');
        await expect(
          videos.findOneByOrFail({ id: video.id }),
        ).resolves.toMatchObject({ processing_status: 'uploading' });

        await retry(video);
        await expectGone(video);
      },
    );

    // Cada teste para um lado num ponto exato, em vez de depender de quem é mais rápido.
    // Os spies só valem uma vez: a chamada seguinte já é a original.
    describe('conclusão e cancelamento simultâneos', () => {
      let videosService: VideosService;
      let video: Video;
      let etag: string;

      beforeEach(async () => {
        videosService = module.get(VideosService, { strict: false });
        video = await initiate();
        etag = await sendPart(video, 1, 'conteudo');
      });

      const complete = () =>
        service.complete(channel.user_id, video.public_id, [
          { partNumber: 1, etag },
        ]);
      const cancel = () => service.cancel(channel.user_id, video.public_id);

      it('should keep the video when the completion is accepted before the removal', async () => {
        jest
          .spyOn(videosService, 'deleteUploading')
          .mockImplementationOnce(async (...args) => {
            await complete();
            return videosService.deleteUploading(...args);
          });

        await expect(cancel()).rejects.toThrow(VideoNotUploadingException);

        await expect(
          videos.findOneByOrFail({ id: video.id }),
        ).resolves.toMatchObject({ processing_status: 'processing' });
        await expect(storage.getObjectSize(video.original_key)).resolves.toBe(
          8,
        );
      });

      it('should leave nothing when the removal happens before the completion is accepted', async () => {
        jest
          .spyOn(videosService, 'transition')
          .mockImplementationOnce(async (...args) => {
            await cancel();
            return videosService.transition(...args);
          });

        await expect(complete()).rejects.toThrow(VideoNotFoundException);

        await expectGone(video);
      });

      it('should leave nothing when the object is assembled during the removal', async () => {
        let completion: Promise<unknown> = Promise.resolve();
        jest
          .spyOn(storage, 'abortMultipartUpload')
          .mockImplementationOnce(async (...args) => {
            // A conclusão só termina depois do commit da remoção, então aqui se espera só a montagem.
            completion = expect(complete()).rejects.toThrow(
              VideoNotFoundException,
            );
            await waitUntil(
              async () =>
                (await storage.getObjectSize(video.original_key)) !== null,
            );
            return storage.abortMultipartUpload(...args);
          });

        await cancel();
        await completion;

        await expectGone(video);
      });
    });
  });
});
