import {
  DeleteObjectsCommand,
  S3Client,
  paginateListObjectsV2,
} from '@aws-sdk/client-s3';
import storageConfig from '../config/storage.config';

/** Menor parte que o S3 aceita quando ela não é a última. */
export const MIN_PART_SIZE = 5 * 1024 * 1024;

export function createTestS3Client(): S3Client {
  const config = storageConfig();
  return new S3Client({
    endpoint: config.endpoint,
    region: config.region,
    forcePathStyle: true,
    credentials: {
      accessKeyId: config.accessKey,
      secretAccessKey: config.secretKey,
    },
  });
}

/** Apaga os objetos do bucket da suíte; recusa qualquer outro bucket. */
export async function cleanTestBucket(client: S3Client): Promise<void> {
  const { bucket: Bucket } = storageConfig();
  if (!Bucket.endsWith('-test')) {
    throw new Error(`Refusing to clean non-test bucket "${Bucket}"`);
  }
  for await (const page of paginateListObjectsV2({ client }, { Bucket })) {
    const Objects = (page.Contents ?? []).map(({ Key }) => ({ Key }));
    if (Objects.length > 0) {
      await client.send(
        new DeleteObjectsCommand({ Bucket, Delete: { Objects } }),
      );
    }
  }
}

/** Envia uma parte como o navegador faria e devolve o `ETag`. */
export async function putPart(url: string, body: Buffer): Promise<string> {
  const response = await fetch(url, {
    method: 'PUT',
    body: new Uint8Array(body),
  });
  if (!response.ok) {
    throw new Error(`Part upload failed with status ${response.status}`);
  }
  return response.headers.get('etag')!;
}
