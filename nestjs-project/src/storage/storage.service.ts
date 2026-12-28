import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateBucketCommand,
  CreateMultipartUploadCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  ListPartsCommand,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
  UploadPartCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import {
  Inject,
  Injectable,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import storageConfig from '../config/storage.config';
import {
  StorageInvalidPartsError,
  StorageUploadNotFoundError,
} from './storage.errors';

export interface CompletedPart {
  partNumber: number;
  etag: string;
}

export interface StoredPart extends CompletedPart {
  size: number;
}

export interface SignGetObjectOptions {
  expiresIn: number;
  /** `public`: URL usada pelo navegador; `internal`: usada dentro da rede do Compose. */
  endpoint: 'public' | 'internal';
  contentDisposition?: string;
}

const INVALID_PARTS_CODES = [
  'InvalidPart',
  'InvalidPartOrder',
  'EntityTooSmall',
];

@Injectable()
export class StorageService implements OnModuleInit, OnModuleDestroy {
  private readonly bucket: string;
  private readonly internalClient: S3Client;
  /** Só assina URLs: o host faz parte da assinatura, então o endereço do navegador exige outro cliente. */
  private readonly publicClient: S3Client;

  constructor(
    @Inject(storageConfig.KEY)
    config: ConfigType<typeof storageConfig>,
  ) {
    this.bucket = config.bucket;
    const createClient = (endpoint: string) =>
      new S3Client({
        endpoint,
        region: config.region,
        forcePathStyle: true,
        credentials: {
          accessKeyId: config.accessKey,
          secretAccessKey: config.secretKey,
        },
        requestChecksumCalculation: 'WHEN_REQUIRED',
      });
    this.internalClient = createClient(config.endpoint);
    this.publicClient = createClient(config.publicEndpoint);
  }

  async onModuleInit(): Promise<void> {
    try {
      await this.internalClient.send(
        new HeadBucketCommand({ Bucket: this.bucket }),
      );
    } catch (error) {
      if (!this.isNotFound(error)) throw error;
      await this.createBucket();
    }
  }

  onModuleDestroy(): void {
    this.internalClient.destroy();
    this.publicClient.destroy();
  }

  async createMultipartUpload(
    key: string,
    contentType: string,
  ): Promise<string> {
    const { UploadId } = await this.internalClient.send(
      new CreateMultipartUploadCommand({
        Bucket: this.bucket,
        Key: key,
        ContentType: contentType,
      }),
    );
    if (!UploadId) {
      throw new Error('Storage did not return an upload id');
    }
    return UploadId;
  }

  async signUploadPart(
    key: string,
    uploadId: string,
    partNumber: number,
    expiresIn: number,
  ): Promise<string> {
    return getSignedUrl(
      this.publicClient,
      new UploadPartCommand({
        Bucket: this.bucket,
        Key: key,
        UploadId: uploadId,
        PartNumber: partNumber,
      }),
      { expiresIn },
    );
  }

  async listParts(key: string, uploadId: string): Promise<StoredPart[]> {
    const parts: StoredPart[] = [];
    try {
      // `paginateListParts` só para sem marcador, e o MinIO o devolve até na última página.
      let marker: string | undefined;
      let hasMore = true;
      while (hasMore) {
        const page = await this.internalClient.send(
          new ListPartsCommand({
            Bucket: this.bucket,
            Key: key,
            UploadId: uploadId,
            PartNumberMarker: marker,
          }),
        );
        for (const part of page.Parts ?? []) {
          parts.push({
            partNumber: part.PartNumber!,
            etag: part.ETag!,
            size: part.Size!,
          });
        }
        marker = page.NextPartNumberMarker;
        hasMore = page.IsTruncated === true;
      }
    } catch (error) {
      throw this.translateUploadError(error);
    }
    return parts;
  }

  async completeMultipartUpload(
    key: string,
    uploadId: string,
    parts: CompletedPart[],
  ): Promise<void> {
    // O S3 exige as partes em ordem crescente.
    const ordered = [...parts].sort((a, b) => a.partNumber - b.partNumber);
    try {
      await this.internalClient.send(
        new CompleteMultipartUploadCommand({
          Bucket: this.bucket,
          Key: key,
          UploadId: uploadId,
          MultipartUpload: {
            Parts: ordered.map(({ partNumber, etag }) => ({
              PartNumber: partNumber,
              ETag: etag,
            })),
          },
        }),
      );
    } catch (error) {
      throw this.translateUploadError(error);
    }
  }

  async abortMultipartUpload(key: string, uploadId: string): Promise<void> {
    try {
      await this.internalClient.send(
        new AbortMultipartUploadCommand({
          Bucket: this.bucket,
          Key: key,
          UploadId: uploadId,
        }),
      );
    } catch (error) {
      throw this.translateUploadError(error);
    }
  }

  /** Tamanho em bytes, ou `null` se o objeto não existe. */
  async getObjectSize(key: string): Promise<number | null> {
    try {
      const { ContentLength } = await this.internalClient.send(
        new HeadObjectCommand({ Bucket: this.bucket, Key: key }),
      );
      return ContentLength ?? 0;
    } catch (error) {
      if (this.isNotFound(error)) return null;
      throw error;
    }
  }

  async putObject(
    key: string,
    body: Buffer,
    contentType: string,
  ): Promise<void> {
    await this.internalClient.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
      }),
    );
  }

  /** Apagar um objeto que não existe não é erro. */
  async deleteObject(key: string): Promise<void> {
    await this.internalClient.send(
      new DeleteObjectCommand({ Bucket: this.bucket, Key: key }),
    );
  }

  async signGetObject(
    key: string,
    { expiresIn, endpoint, contentDisposition }: SignGetObjectOptions,
  ): Promise<string> {
    return getSignedUrl(
      endpoint === 'public' ? this.publicClient : this.internalClient,
      new GetObjectCommand({
        Bucket: this.bucket,
        Key: key,
        ResponseContentDisposition: contentDisposition,
      }),
      { expiresIn },
    );
  }

  private async createBucket(): Promise<void> {
    try {
      await this.internalClient.send(
        new CreateBucketCommand({ Bucket: this.bucket }),
      );
    } catch (error) {
      // API e worker sobem juntos: o outro processo pode ter criado o bucket primeiro.
      const createdByOther =
        error instanceof S3ServiceException &&
        ['BucketAlreadyOwnedByYou', 'BucketAlreadyExists'].includes(error.name);
      if (!createdByOther) throw error;
    }
  }

  private isNotFound(error: unknown): boolean {
    return (
      error instanceof S3ServiceException &&
      error.$metadata.httpStatusCode === 404
    );
  }

  private translateUploadError(error: unknown): unknown {
    if (error instanceof S3ServiceException) {
      if (error.name === 'NoSuchUpload') {
        return new StorageUploadNotFoundError({ cause: error });
      }
      if (INVALID_PARTS_CODES.includes(error.name)) {
        return new StorageInvalidPartsError({ cause: error });
      }
    }
    return error;
  }
}
