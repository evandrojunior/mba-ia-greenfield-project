import { Test } from '@nestjs/testing';
import storageConfig from '../config/storage.config';
import { StorageService } from './storage.service';

const config = {
  endpoint: 'http://storage-interno:9000',
  publicEndpoint: 'http://cdn.exemplo.test:9000',
  region: 'us-east-1',
  bucket: 'bucket-de-teste',
  accessKey: 'access',
  secretKey: 'secret',
};

describe('StorageService — URLs assinadas', () => {
  let service: StorageService;

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [
        StorageService,
        { provide: storageConfig.KEY, useValue: config },
      ],
    }).compile();
    service = module.get(StorageService);
  });

  it('should sign the upload of a part with the public host and the given expiration', async () => {
    const url = new URL(
      await service.signUploadPart('videos/1/original', 'upload-1', 7, 900),
    );

    expect(url.origin).toBe('http://cdn.exemplo.test:9000');
    expect(url.pathname).toBe('/bucket-de-teste/videos/1/original');
    expect(url.searchParams.get('partNumber')).toBe('7');
    expect(url.searchParams.get('uploadId')).toBe('upload-1');
    expect(url.searchParams.get('X-Amz-Expires')).toBe('900');
    // O navegador não calcula checksum: exigir um quebraria o envio.
    expect(url.search).not.toContain('checksum-crc32');
  });

  it.each([
    ['public', 'http://cdn.exemplo.test:9000'],
    ['internal', 'http://storage-interno:9000'],
  ] as const)(
    'should sign the read of an object with the %s host',
    async (endpoint, origin) => {
      const url = new URL(
        await service.signGetObject('videos/1/original', {
          expiresIn: 3600,
          endpoint,
        }),
      );

      expect(url.origin).toBe(origin);
      expect(url.searchParams.get('X-Amz-Expires')).toBe('3600');
      expect(url.searchParams.has('response-content-disposition')).toBe(false);
    },
  );

  it('should include the content disposition when given', async () => {
    const url = new URL(
      await service.signGetObject('videos/1/original', {
        expiresIn: 3600,
        endpoint: 'public',
        contentDisposition: 'attachment; filename="a.mp4"',
      }),
    );

    expect(url.searchParams.get('response-content-disposition')).toBe(
      'attachment; filename="a.mp4"',
    );
  });
});
