---
libs:
  "@aws-sdk/client-s3":
    version: "^3.1197.0"
    context7_id: "/aws/aws-sdk-js-v3"
    fetched_at: "2026-12-28T10:55:02-03:00"
  "@aws-sdk/s3-request-presigner":
    version: "^3.1197.0"
    context7_id: "/aws/aws-sdk-js-v3"
    fetched_at: "2026-12-28T10:55:02-03:00"
  "@nestjs/bullmq":
    version: "^11.0.5"
    context7_id: "/nestjs/docs.nestjs.com"
    fetched_at: "2026-12-28T10:55:02-03:00"
  "bullmq":
    version: "^6.9.3"
    context7_id: "/taskforcesh/bullmq"
    fetched_at: "2026-12-28T10:55:02-03:00"
  "ioredis":
    version: "^5.11.1"
    context7_id: "/redis/ioredis"
    fetched_at: "2026-12-28T10:55:02-03:00"
sources_mtime:
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-28T10:53:33-03:00"
---

# phase-03-videos — Library References

Resumo da documentação (Context7) das bibliotecas decididas nesta fase, só com o que os TDs usam. As versões são as atuais no npm em 2026-12-28, exceto `@nestjs/bullmq`, fixada pelo TD-03, e `ioredis`, mantida na 5 porque o `typeorm` 0.3.x do projeto declara o peer `ioredis@^5.0.4`.

**Compatibilidade (npm):** `@nestjs/bullmq@11.0.5` aceita NestJS 10/11 e `bullmq` 3 a 6. No `bullmq` 6 o `ioredis` (>= 5) virou peer dependency opcional, então precisa ser instalado explicitamente. `@aws-sdk/*` exige Node >= 20 (o projeto usa 25.6).

### @aws-sdk/client-s3

Usada em TD-01, TD-02, TD-07.

```typescript
const s3 = new S3Client({
  endpoint,              // interno (Compose) ou público, conforme o uso
  forcePathStyle: true,  // bucket no caminho; necessário com endpoint próprio
  region,
  credentials: { accessKeyId, secretAccessKey },
  requestChecksumCalculation: 'WHEN_REQUIRED',
});
```

- Comandos do fluxo: `CreateMultipartUploadCommand`, `UploadPartCommand` (só assinado), `ListPartsCommand`, `CompleteMultipartUploadCommand`, `AbortMultipartUploadCommand`, `HeadObjectCommand` (tamanho real no `complete`), `DeleteObjectCommand`, `GetObjectCommand`.
- `ListParts` exige `Bucket`, `Key` e `UploadId`, e pagina com `MaxParts` e `PartNumberMarker`. `Complete` recebe `MultipartUpload.Parts` com `PartNumber` e `ETag`.
- `requestChecksumCalculation` tem padrão `WHEN_SUPPORTED`, que acrescenta CRC32 às operações que o suportam. Com `WHEN_REQUIRED`, o checksum só entra quando a operação exige. Usar nas URLs de `UploadPart`, já que quem envia os bytes é o navegador.
- O host faz parte da assinatura: são dois clientes, um com o endpoint público (URLs do navegador) e outro com o interno (API e worker).

### @aws-sdk/s3-request-presigner

Usada em TD-02, TD-07, TD-09.

```typescript
const url = await getSignedUrl(
  publicS3,
  new UploadPartCommand({ Bucket, Key, UploadId, PartNumber }),
  { expiresIn: 900 },
);
```

- `expiresIn` é em segundos, com padrão 900. Para streaming e download o TD-07 pede cerca de 3600.
- O download usa `GetObjectCommand` com `ResponseContentDisposition` do tipo `attachment`.
- URL presignada é credencial temporária: não registrar em log (TD-09).

### @nestjs/bullmq

Usada em TD-03, TD-04. A documentação consultada é a da versão atual do NestJS; os trechos abaixo devem ser conferidos contra a 11.0.5 na implementação.

```typescript
BullModule.forRootAsync({
  imports: [ConfigModule],
  inject: [queueConfig.KEY],
  useFactory: (cfg: ConfigType<typeof queueConfig>) => ({
    connection: { host: cfg.host, port: cfg.port },
  }),
});
BullModule.registerQueue({ name: 'video-processing' });

constructor(@InjectQueue('video-processing') private readonly queue: Queue) {}

@Processor('video-processing')
export class VideoProcessor extends WorkerHost {
  async process(job: Job<{ videoId: string }>) {}

  @OnWorkerEvent('failed')
  onFailed(job: Job, error: Error) {}
}
```

- A opção é `connection`; a chave `redis` que aparece na documentação pertence ao `@nestjs/bull` antigo.
- O `@Processor` só deve ser registrado no módulo do entrypoint do worker (TD-04), para a API não consumir jobs.

### bullmq

Usada em TD-03, TD-05 (limpeza), TD-08.

```typescript
await queue.add('process', { videoId }, {
  jobId: videoId,
  attempts: 3,
  backoff: { type: 'exponential', delay: 1000 },
});

await queue.upsertJobScheduler(
  'expire-uploads',
  { every: 3_600_000 },
  { name: 'expire-uploads' },
);
```

- `attempts` é o total de tentativas. Sem ele não há repetição; sem `backoff` a repetição é imediata.
- Falha permanente: lançar `UnrecoverableError` move o job para `failed` sem repetir, ignorando `attempts`.
- `jobId` já existente faz o `add` ser ignorado. O job removido por `removeOnComplete` ou `removeOnFail` deixa de contar como existente. O ID não pode conter `:` nem ser só dígitos; UUID atende.
- Job periódico: `upsertJobScheduler`. A forma antiga `add(..., { repeat })` foi removida na v6.
- Na v6, `Queue#client` também foi removido; o acesso ao cliente é por `queue.getBackend().client`.

### ioredis

Usada em TD-03, como cliente do BullMQ; não há uso direto previsto.

- `maxRetriesPerRequest` tem padrão 20: ao atingi-lo, os comandos em espera são rejeitados com `MaxRetriesPerRequestError`. Com `null` o limite é desligado e a fila de comandos é mantida durante a queda.
- `retryStrategy(times)` devolve o atraso em ms; se não devolver número, o cliente para de reconectar. O padrão é backoff exponencial até 5s, com jitter.
- `quit()` e `disconnect()` encerram sem reconectar.
