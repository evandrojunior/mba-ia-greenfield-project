import {
  DeleteBucketCommand,
  HeadBucketCommand,
  type S3Client,
} from '@aws-sdk/client-s3';
import { Test, type TestingModule } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import storageConfig from '../config/storage.config';
import {
  MIN_PART_SIZE,
  cleanTestBucket,
  createTestS3Client,
  putPart,
} from '../test/storage';
import {
  StorageInvalidPartsError,
  StorageUploadNotFoundError,
} from './storage.errors';
import { StorageService } from './storage.service';

const createModule = async (bucket: string): Promise<TestingModule> => {
  const module = await Test.createTestingModule({
    providers: [
      StorageService,
      {
        provide: storageConfig.KEY,
        useValue: { ...storageConfig(), bucket },
      },
    ],
  }).compile();
  return module.init();
};

describe('StorageService (integration)', () => {
  const { bucket, endpoint } = storageConfig();
  let module: TestingModule;
  let service: StorageService;
  let s3: S3Client;
  let key: string;

  beforeAll(async () => {
    s3 = createTestS3Client();
    module = await createModule(bucket);
    service = module.get(StorageService);
  });

  beforeEach(() => {
    key = `videos/${randomUUID()}/original`;
  });

  afterAll(async () => {
    await cleanTestBucket(s3);
    s3.destroy();
    await module.close();
  });

  const uploadPart = async (
    uploadId: string,
    partNumber: number,
    body: Buffer,
  ) =>
    putPart(await service.signUploadPart(key, uploadId, partNumber, 900), body);

  describe('bucket', () => {
    it('should create the bucket when two processes start together, and accept it on restart', async () => {
      const name = `streamtube-${randomUUID()}-test`;

      const modules = await Promise.all([
        createModule(name),
        createModule(name),
      ]);
      modules.push(await createModule(name));

      await expect(
        s3.send(new HeadBucketCommand({ Bucket: name })),
      ).resolves.toBeDefined();

      await s3.send(new DeleteBucketCommand({ Bucket: name }));
      await Promise.all(modules.map((m) => m.close()));
    });

    it('should refuse unsigned reads', async () => {
      await service.putObject(key, Buffer.from('privado'), 'text/plain');

      const response = await fetch(`${endpoint}/${bucket}/${key}`);

      expect(response.status).toBe(403);
    });
  });

  describe('multipart', () => {
    it('should assemble the object from parts given out of order', async () => {
      const uploadId = await service.createMultipartUpload(key, 'video/mp4');
      const first = Buffer.alloc(MIN_PART_SIZE, 'a');
      const second = Buffer.from('fim');
      const etag2 = await uploadPart(uploadId, 2, second);
      const etag1 = await uploadPart(uploadId, 1, first);

      await service.completeMultipartUpload(key, uploadId, [
        { partNumber: 2, etag: etag2 },
        { partNumber: 1, etag: etag1 },
      ]);

      await expect(service.getObjectSize(key)).resolves.toBe(
        first.length + second.length,
      );
      const url = await service.signGetObject(key, {
        expiresIn: 60,
        endpoint: 'internal',
      });
      const response = await fetch(url);
      expect(response.headers.get('content-type')).toBe('video/mp4');
      const body = Buffer.from(await response.arrayBuffer());
      expect(body.subarray(-3).toString()).toBe('fim');
    });

    it('should let the browser origin read the ETag of an uploaded part', async () => {
      const uploadId = await service.createMultipartUpload(key, 'video/mp4');
      const url = await service.signUploadPart(key, uploadId, 1, 900);

      const response = await fetch(url, {
        method: 'PUT',
        body: 'parte',
        headers: { Origin: 'http://localhost:3001' },
      });

      expect(response.status).toBe(200);
      expect(response.headers.get('etag')).toBeTruthy();
      expect(response.headers.get('access-control-allow-origin')).toBe(
        'http://localhost:3001',
      );
      expect(
        response.headers.get('access-control-expose-headers')?.toLowerCase(),
      ).toContain('etag');
    });

    it('should list only the received parts, with etag and size', async () => {
      const uploadId = await service.createMultipartUpload(key, 'video/mp4');
      const etag1 = await uploadPart(uploadId, 1, Buffer.from('um'));
      const etag3 = await uploadPart(uploadId, 3, Buffer.from('tres'));

      await expect(service.listParts(key, uploadId)).resolves.toEqual([
        { partNumber: 1, etag: etag1, size: 2 },
        { partNumber: 3, etag: etag3, size: 4 },
      ]);
    });

    it('should list more parts than fit in one page', async () => {
      const uploadId = await service.createMultipartUpload(key, 'video/mp4');
      const total = 1005;
      const numbers = Array.from({ length: total }, (_, i) => i + 1);
      while (numbers.length > 0) {
        await Promise.all(
          numbers
            .splice(0, 50)
            .map((n) => uploadPart(uploadId, n, Buffer.from('x'))),
        );
      }

      const parts = await service.listParts(key, uploadId);

      expect(parts.map((p) => p.partNumber)).toEqual(
        Array.from({ length: total }, (_, i) => i + 1),
      );
      await service.abortMultipartUpload(key, uploadId);
    }, 60_000);

    it('should discard the parts on abort', async () => {
      const uploadId = await service.createMultipartUpload(key, 'video/mp4');
      await uploadPart(uploadId, 1, Buffer.from('um'));

      await service.abortMultipartUpload(key, uploadId);

      await expect(service.listParts(key, uploadId)).rejects.toBeInstanceOf(
        StorageUploadNotFoundError,
      );
      await expect(
        service.completeMultipartUpload(key, uploadId, [
          { partNumber: 1, etag: 'x' },
        ]),
      ).rejects.toBeInstanceOf(StorageUploadNotFoundError);
    });

    it('should reject a divergent etag, a missing part and a small middle part', async () => {
      const uploadId = await service.createMultipartUpload(key, 'video/mp4');
      const etag1 = await uploadPart(uploadId, 1, Buffer.from('pequena'));
      const etag2 = await uploadPart(uploadId, 2, Buffer.from('ultima'));
      const divergent = '"00000000000000000000000000000000"';

      for (const parts of [
        [{ partNumber: 1, etag: divergent }],
        [
          { partNumber: 1, etag: etag1 },
          { partNumber: 9, etag: etag2 },
        ],
        [
          { partNumber: 1, etag: etag1 },
          { partNumber: 2, etag: etag2 },
        ],
      ]) {
        await expect(
          service.completeMultipartUpload(key, uploadId, parts),
        ).rejects.toBeInstanceOf(StorageInvalidPartsError);
      }
      // O upload continua aberto depois das recusas.
      await expect(service.listParts(key, uploadId)).resolves.toHaveLength(2);
    });
  });

  describe('objetos', () => {
    it('should return null for the size of a missing object', async () => {
      await expect(service.getObjectSize(key)).resolves.toBeNull();
    });

    it('should delete an object and tolerate deleting it again', async () => {
      await service.putObject(key, Buffer.from('x'), 'text/plain');

      await service.deleteObject(key);
      await service.deleteObject(key);

      await expect(service.getObjectSize(key)).resolves.toBeNull();
    });

    it('should serve byte ranges through a signed URL', async () => {
      await service.putObject(key, Buffer.alloc(500, 'a'), 'video/mp4');
      const url = await service.signGetObject(key, {
        expiresIn: 60,
        endpoint: 'public',
        contentDisposition: 'attachment; filename="a.mp4"',
      });

      const response = await fetch(url, {
        headers: { Range: 'bytes=0-99' },
      });

      expect(response.status).toBe(206);
      expect((await response.arrayBuffer()).byteLength).toBe(100);
      expect(response.headers.get('content-disposition')).toBe(
        'attachment; filename="a.mp4"',
      );
    });
  });
});
