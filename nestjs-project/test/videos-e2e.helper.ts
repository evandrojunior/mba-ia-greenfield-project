import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage, ThrottlerStorageService } from '@nestjs/throttler';
import request from 'supertest';
import { App } from 'supertest/types';
import { DataSource, Repository } from 'typeorm';
import { AppModule } from '../src/app.module';
import { DomainExceptionFilter } from '../src/common/filters/domain-exception.filter';
import { ValidationExceptionFilter } from '../src/common/filters/validation-exception.filter';
import { MailService } from '../src/mail/mail.service';
import { cleanAllTables } from '../src/test/create-test-data-source';
import { useCompleteUploadBodyParser } from '../src/videos/complete-upload-body-parser';
import { Video } from '../src/videos/entities/video.entity';

export interface ErrorBody {
  statusCode: number;
  error: string;
  message: string | string[];
}

export interface InitiateBody {
  public_id: string;
  title: string;
  processing_status: string;
  publication_status: string;
  part_size: number;
  part_count: number;
}

export interface SignPartsBody {
  parts: { part_number: number; url: string }[];
  expires_in: number;
}

/** Aplicação completa dos testes E2E de vídeo, com Postgres, MinIO e Redis reais. */
export class VideosE2eApp {
  readonly videos: Repository<Video>;

  private constructor(
    readonly app: INestApplication<App>,
    readonly dataSource: DataSource,
    private readonly throttlerStorage: ThrottlerStorageService,
  ) {
    this.videos = dataSource.getRepository(Video);
  }

  /** `Test.createTestingModule` não executa o `main.ts`: a configuração global é repetida aqui. */
  static async create(): Promise<VideosE2eApp> {
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    const app = moduleFixture.createNestApplication<INestApplication<App>>();
    useCompleteUploadBodyParser(app);
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    app.useGlobalFilters(
      new DomainExceptionFilter(),
      new ValidationExceptionFilter(),
    );
    await app.init();
    return new VideosE2eApp(
      app,
      app.get(DataSource),
      app.get<ThrottlerStorageService>(ThrottlerStorage),
    );
  }

  http() {
    return request(this.app.getHttpServer());
  }

  async reset(): Promise<void> {
    await cleanAllTables(this.dataSource);
    this.throttlerStorage.storage.clear();
  }

  async close(): Promise<void> {
    await cleanAllTables(this.dataSource);
    await this.app.close();
  }

  /** Registro, confirmação e login pelas rotas; só a entrega do e-mail é interceptada, para ler o token. */
  async signIn(email: string): Promise<string> {
    const password = 'password123';
    let token = '';
    const spy = jest
      .spyOn(this.app.get(MailService), 'sendConfirmationEmail')
      .mockImplementationOnce((_email, _name, confirmationToken) => {
        token = confirmationToken;
        return Promise.resolve();
      });
    await this.http()
      .post('/auth/register')
      .send({ email, password })
      .expect(201);
    spy.mockRestore();
    await this.http().get('/auth/confirm-email').query({ token }).expect(204);
    const res = await this.http()
      .post('/auth/login')
      .send({ email, password })
      .expect(200);
    return (res.body as { access_token: string }).access_token;
  }

  /** Inicia um upload pela API e devolve o `public_id`. */
  async initiateUpload(token: string, size: number): Promise<string> {
    const res = await this.http()
      .post('/videos')
      .auth(token, { type: 'bearer' })
      .send({ filename: 'aula.mp4', content_type: 'video/mp4', size })
      .expect(201);
    return (res.body as InitiateBody).public_id;
  }

  /** Assina a parte pela API e a envia ao storage com `PUT`, como o navegador. */
  async sendPart(
    token: string,
    publicId: string,
    partNumber: number,
    content: Buffer,
  ): Promise<Response> {
    const res = await this.http()
      .post(`/videos/${publicId}/upload/part-urls`)
      .auth(token, { type: 'bearer' })
      .send({ part_numbers: [partNumber] })
      .expect(200);
    const { parts } = res.body as SignPartsBody;
    return fetch(parts[0].url, {
      method: 'PUT',
      body: new Uint8Array(content),
    });
  }
}
