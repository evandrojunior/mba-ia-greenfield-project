---
kind: phase
name: phase-03-videos
test_specs_aware: true
sources_mtime:
  docs/phases/phase-03-videos/context.md: "2026-12-28T10:55:02-03:00"
  docs/phases/phase-03-videos/library-refs.md: "2026-12-28T15:14:50-03:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-28T10:53:33-03:00"
  docs/decisions/technical-decisions-openapi-docs-nestjs.md: "2026-12-16T16:01:05-03:00"
  docs/decisions/technical-decisions-next-frontend-openapi-typing.md: "2026-12-16T16:01:05-03:00"
---

# Phase 03 — Upload e Processamento de Vídeos

## Objective

Entregar no backend o upload de vídeos de até 10GB direto para o object storage, com pré-cadastro automático como rascunho, processamento em segundo plano (duração, metadados e thumbnail), URL única por vídeo, e reprodução via streaming e download sem que os bytes passem pela API.

---

## Step Implementations

### SI-03.1 — Infra: Subir MinIO, Redis e FFmpeg no Compose

**Description:** Acrescenta ao `nestjs-project/compose.yaml` o object storage e a fila, e o FFmpeg à imagem de desenvolvimento, para que os SIs seguintes sejam testados contra serviços reais.

**Technical actions:**

1. Alterar `nestjs-project/Dockerfile.dev` — acrescentar `ffmpeg` ao `apt install`; a mesma imagem serve ao worker (per `phase-03-videos/TD-04`) e à API, onde a suíte de testes roda
2. Criar o serviço `minio` em `nestjs-project/compose.yaml` — imagem `pgsty/minio:RELEASE.2026-08-04T00-00-00Z`, conferindo antes que ela baixa e roda na arquitetura local; portas 9000 (API S3) e 9001 (console), `MINIO_API_CORS_ALLOW_ORIGIN=http://localhost:3001`, credenciais de desenvolvimento e healthcheck (per `phase-03-videos/TD-01`)
3. Criar o serviço `redis` em `nestjs-project/compose.yaml` — imagem oficial com tag de versão fixa e healthcheck com `redis-cli ping` (per `phase-03-videos/TD-03`)
4. Fazer `nestjs-api` depender de `minio` e `redis` com `condition: service_healthy`
5. Alterar `scripts/up.sh` — usar `docker compose up -d --build` no backend, para que a mudança do Dockerfile chegue a quem já tem a imagem antiga

**Tests:** _(empty — Infra)_

**Dependencies:** none

**Acceptance criteria:**

- `docker compose ps` em `nestjs-project/` mostra `minio` e `redis` como `healthy`
- `docker compose exec nestjs-api ffprobe -version` e `ffmpeg -version` terminam com código 0
- Uma requisição preflight para `http://localhost:9000` com `Origin: http://localhost:3001` volta com essa origem liberada
- `GET /` na API continua retornando `200`

---

### SI-03.2 — Infra: Instalar Dependências, Configurar Namespaces e Extrair CoreModule

**Description:** Instala as bibliotecas da fase, cria os namespaces de configuração e reúne a infraestrutura comum num módulo que a API e o worker importam.

**Technical actions:**

1. Instalar no container `@aws-sdk/client-s3@^3.1197.0`, `@aws-sdk/s3-request-presigner@^3.1197.0`, `@nestjs/bullmq@^11.0.5`, `bullmq@^6.9.3` e `ioredis@^5.11.1`, e rodar `npm audit` em seguida (per `phase-03-videos/TD-01`, `phase-03-videos/TD-03`)
2. Criar `src/config/storage.config.ts` (`endpoint`, `publicEndpoint`, `region`, `bucket`, `accessKey`, `secretKey`) e `src/config/queue.config.ts` (`host`, `port`, `prefix`) com `registerAs` (per `phase-01-configuracao-base/TD-03`)
3. Atualizar `src/config/env.validation.ts` e `.env.example` — `STORAGE_ACCESS_KEY` e `STORAGE_SECRET_KEY` obrigatórias; com padrão: `STORAGE_ENDPOINT` (`http://minio:9000`), `STORAGE_PUBLIC_ENDPOINT` (`http://localhost:9000`, o endereço visto pelo navegador), `STORAGE_REGION` (`us-east-1`), `STORAGE_BUCKET` (`streamtube`), `REDIS_HOST` (`redis`), `REDIS_PORT` (`6379`), `QUEUE_PREFIX` (`bull`)
4. Criar `src/core/core.module.ts` — mover do `AppModule` o `ConfigModule.forRoot` e o `TypeOrmModule.forRootAsync`, e acrescentar `BullModule.forRootAsync` com `connection` e `prefix`; `AppModule` passa a importar `CoreModule`
5. Criar `src/test/setup-env.ts` e registrá-lo em `setupFiles` do Jest unitário e do e2e, depois de `dotenv/config` — define `QUEUE_PREFIX` e `STORAGE_BUCKET` próprios de teste, para o worker do Compose não consumir jobs da suíte, e iguala `STORAGE_PUBLIC_ENDPOINT` a `STORAGE_ENDPOINT`, porque os testes acessam as URLs de dentro da rede do Compose

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `envValidationSchema` | Unit: variáveis de storage obrigatórias e padrões novos | `src/config/env.validation.integration-spec.ts` |
| `CoreModule` | Unit: compilação do módulo | `src/core/core.module.spec.ts` |

**Dependencies:** SI-03.1 — a compilação do módulo conecta no Redis

**Acceptance criteria:**

- A aplicação sobe com o `.env` derivado do `.env.example`, e `GET /` retorna `200`
- Sem `STORAGE_ACCESS_KEY` ou `STORAGE_SECRET_KEY`, a aplicação não sobe e o erro cita a variável ausente
- `POST /auth/login` com credenciais válidas continua retornando `200` depois da extração do `CoreModule`
- `npm run migration:run` continua funcionando com o `data-source.ts` existente

---

### SI-03.3 — Criar StorageModule

**Description:** Isola o object storage atrás de um serviço único, o que mantém o SDK da AWS fora das regras de vídeo.

**Technical actions:**

1. Criar `src/storage/storage.service.ts` com dois `S3Client` — um com `endpoint` (operações da API e do worker) e outro com `publicEndpoint` (só para assinar URLs do navegador, pois o host faz parte da assinatura); ambos com `forcePathStyle: true` e `requestChecksumCalculation: 'WHEN_REQUIRED'` (per `phase-03-videos/TD-01`)
2. Implementar as operações de multipart — criar, assinar `UploadPart`, listar partes com paginação, completar e abortar; traduzir os erros do SDK para `StorageUploadNotFoundError` e `StorageInvalidPartsError` em `src/storage/storage.errors.ts` (per `phase-03-videos/TD-02`)
3. Implementar as operações de objeto — obter tamanho (`null` se o objeto não existe), gravar, apagar e assinar `GetObject` com o cliente público ou interno, aceitando `ResponseContentDisposition` (per `phase-03-videos/TD-07`, `phase-03-videos/TD-09`)
4. Garantir o bucket privado único em `onModuleInit`, tolerando a criação simultânea por API e worker (per `phase-03-videos/TD-10`)
5. Criar `src/storage/storage.module.ts` exportando `StorageService`

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `StorageService` | Unit: host e expiração das URLs assinadas, público e interno | `src/storage/storage.service.spec.ts` |
| `StorageService` | Integration: MinIO real — multipart completo, listagem, aborto, erros traduzidos, `Range` e objeto ausente | `src/storage/storage.service.integration-spec.ts` |
| `StorageModule` | Unit: compilação do módulo | `src/storage/storage.module.spec.ts` |

**Dependencies:** SI-03.2 — configuração e SDK

**Acceptance criteria:**

- Ao subir a aplicação com o storage vazio, o bucket configurado passa a existir; subir de novo não gera erro
- `PUT` numa URL de parte assinada devolve `200` com o header `ETag`, e o navegador consegue ler esse header na origem `http://localhost:3001`
- `GET` numa URL assinada com `Range: bytes=0-99` devolve `206` com 100 bytes
- `GET` direto no objeto, sem assinatura, devolve `403`

---

### SI-03.4 — Criar Entidade Video e Migration

**Description:** Cria a tabela `videos` ligada ao canal, com os dois eixos de estado, e o módulo que a registra.

**Technical actions:**

1. Criar `src/videos/entities/video.entity.ts` conforme o Data Model, com `Video.channel` (`@ManyToOne`) e o lado inverso `Channel.videos` (`@OneToMany`); `bitrate` e `size_bytes` usam o transformer de `src/common/database/bigint.transformer.ts`, que converte para `number` (per `phase-03-videos/TD-05`, `phase-03-videos/TD-06`, `phase-03-videos/TD-09`)
2. Criar `src/videos/videos.module.ts` com `TypeOrmModule.forFeature([Video])` e importá-lo no `AppModule` — sem isso a relação `Channel.videos` quebra a inicialização
3. Gerar a migration `CreateVideos` pelo CLI do TypeORM e revisar tipos, FK e índices
4. Atualizar `src/test/create-test-data-source.ts` — exportar a lista `ALL_ENTITIES` com `Video` e apagar `videos` antes de `channels` em `cleanAllTables`; trocar as listas de entidades repetidas nas specs existentes por `ALL_ENTITIES`
5. Atualizar `src/database/migrations.integration-spec.ts` — incluir a nova migration, a tabela e os dois tipos enum na limpeza inicial, e ajustar a contagem e a expectativa de reversão, que hoje supõem as tabelas de token como última migration

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `Video` | Integration: unicidade de `public_id`, padrões, enums, FK, bigint como `number` | `src/videos/entities/video.entity.integration-spec.ts` |
| Migrations | Integration: aplicar e reverter | `src/database/migrations.integration-spec.ts` |
| `VideosModule` | Unit: compilação do módulo | `src/videos/videos.module.spec.ts` |

**Dependencies:** SI-03.2 — `CoreModule` e ambiente de teste

**Acceptance criteria:**

- `npm run migration:run` cria `videos` com as colunas, a FK e os índices do Data Model; `npm run migration:revert` remove a tabela e os tipos enum
- Inserir um vídeo só com os campos obrigatórios grava `processing_status = 'uploading'` e `publication_status = 'draft'`
- Inserir dois vídeos com o mesmo `public_id` falha por violação de unicidade
- Inserir um vídeo com `channel_id` inexistente falha por violação de chave estrangeira
- Um `size_bytes` de 10737418240 é gravado e lido sem perda

---

### SI-03.5 — Implementar VideosService com ID Público e Regra de Acesso

**Description:** Concentra num serviço a criação do registro com ID único e a decisão de quem enxerga cada vídeo, usada por todos os endpoints.

**Technical actions:**

1. Criar `src/videos/public-id.util.ts` — `crypto.randomBytes(8)` em base64url, 11 caracteres (per `phase-03-videos/TD-06`)
2. Mover `isPgUniqueViolationOnColumn` de `channels.service.ts` para `src/common/database/pg-errors.util.ts` e reutilizá-la nos dois serviços
3. Acrescentar em `src/common/exceptions/domain.exception.ts` as exceções de `CHANNEL_NOT_FOUND`, `VIDEO_NOT_FOUND`, `VIDEO_NOT_UPLOADING`, `VIDEO_NOT_READY`, `UPLOAD_EXPIRED`, `FILE_TOO_LARGE`, `INVALID_UPLOAD_PARTS` e `QUEUE_UNAVAILABLE`, com os status do Error Catalog (per `phase-02-auth/TD-07`)
4. Acrescentar `findByUserId` ao `ChannelsService` e importar `ChannelsModule` no `VideosModule`
5. Criar `src/videos/videos.service.ts` — `createDraft` (novo `public_id` a cada colisão, com limite de tentativas), `findOwned` (não dono recebe `VIDEO_NOT_FOUND`) e `findVisible` (`draft` só para o dono, `published` para todos) (per `phase-03-videos/TD-06`, `phase-03-videos/TD-07`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `generatePublicId` | Unit: formato e tamanho | `src/videos/public-id.util.spec.ts` |
| `isPgUniqueViolationOnColumn` | Unit: ramos | `src/common/database/pg-errors.util.spec.ts` |
| `VideosService` | Unit: retry em colisão, limite de tentativas, matriz de acesso | `src/videos/videos.service.spec.ts` |
| `VideosService` | Integration: colisão real e consultas com o canal | `src/videos/videos.service.integration-spec.ts` |
| `ChannelsService` | Integration: `findByUserId` | `src/channels/channels.service.integration-spec.ts` |

**Dependencies:** SI-03.4 — entidade `Video`

**Acceptance criteria:**

- Criar um vídeo cujo primeiro `public_id` já existe grava o registro com outro `public_id`, sem erro para quem chamou
- Um vídeo `draft` consultado por anônimo ou por outro usuário resulta em `VIDEO_NOT_FOUND`, igual a um vídeo inexistente
- Um vídeo `published` é devolvido a anônimos
- O cadastro com prefixo de e-mail já usado continua gerando um nickname diferente

---

### SI-03.6 — Suportar Autenticação Opcional no JwtAuthGuard

**Description:** Permite que uma rota aceite anônimos e ainda reconheça o dono, o que `@Public()` não faz porque ignora o token.

**Technical actions:**

1. Criar `src/auth/decorators/optional-auth.decorator.ts` — `@OptionalAuth()` por metadata, no padrão de `public.decorator.ts`
2. Alterar `src/auth/guards/jwt-auth.guard.ts` — em rota com `@OptionalAuth()`, sem header `Authorization` a chamada segue anônima; com header, o token é validado e, se inválido, resulta em 401 (per `phase-03-videos/TD-07`)
3. Ajustar `src/auth/decorators/current-user.decorator.ts` para tipar o usuário ausente nas rotas opcionais

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `JwtAuthGuard` | Unit: rota opcional sem token, com token válido e com token inválido; rotas públicas e protegidas sem mudança | `src/auth/guards/jwt-auth.guard.spec.ts` |

**Dependencies:** none

**Acceptance criteria:**

- `GET /auth/me` sem token continua retornando `401`
- `POST /auth/login` com um header `Authorization` inválido continua funcionando como rota pública
- Uma rota opcional chamada com token expirado retorna `401`, e sem token é atendida como anônima

---

### SI-03.7 — Implementar Iniciação e Partes do Upload

**Description:** Cria o rascunho junto com o multipart e entrega ao cliente as URLs para enviar as partes direto ao storage.

**Technical actions:**

1. Criar `src/videos/videos.constants.ts` — tipos aceitos, limite de 10 × 2³⁰ bytes, tamanho de parte (67108864), expirações (900 e 3600 s), janela de 24h, nomes das filas e dos jobs
2. Criar `src/videos/video-uploads.service.ts` com `initiate` — gera o `id`, abre o multipart em `videos/{id}/original` com o `content_type`, e grava o rascunho via `VideosService.createDraft`, com `title` igual ao nome do arquivo sem extensão; se a gravação falhar, aborta o multipart e relança o erro (per `phase-03-videos/TD-02`, `phase-03-videos/TD-05`, `phase-03-videos/TD-10`)
3. Implementar `signParts` — só para o dono e em `uploading`, assina as partes pedidas com o endpoint público (per `phase-03-videos/TD-02`)
4. Implementar `listParts` — devolve as partes que o storage já recebeu; `StorageUploadNotFoundError` vira `UPLOAD_EXPIRED` (per `phase-03-videos/TD-02`)
5. Registrar `VideoUploadsService` e importar `StorageModule` no `VideosModule`

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideoUploadsService` | Unit: compensação, dono, estado, cálculo de `part_count` e título | `src/videos/video-uploads.service.spec.ts` |
| `VideoUploadsService` | Integration: Postgres e MinIO reais — rascunho gravado, envio e listagem de partes | `src/videos/video-uploads.service.integration-spec.ts` |

**Dependencies:** SI-03.3 — storage; SI-03.5 — criação do rascunho e regra de dono

**Acceptance criteria:**

- Iniciar um upload de 10737418240 bytes grava um rascunho em `uploading` e informa `part_count` 160
- Se a gravação do rascunho falhar, não resta multipart aberto no storage
- Depois de enviar as partes 1 e 3, a listagem devolve exatamente essas duas, com `etag` e `size`
- Pedir partes de um vídeo que já saiu de `uploading` resulta em `VIDEO_NOT_UPLOADING`

---

### SI-03.8 — Implementar Conclusão do Upload e Enfileiramento

**Description:** Monta o objeto, confere o tamanho real e enfileira o processamento, de forma que repetir a chamada seja sempre seguro.

**Technical actions:**

1. Registrar a fila `video-processing` no `VideosModule` com `enableOfflineQueue: false` na conexão, para o `add` falhar logo quando o Redis está fora do ar, em vez de prender a requisição (per `phase-03-videos/TD-03`)
2. Implementar `complete` em `VideoUploadsService` — montar o multipart com as partes recebidas; se ele não existe mais, seguir quando o objeto já está montado (repetição após queda) e lançar `UPLOAD_EXPIRED` quando não está; `StorageInvalidPartsError` vira `INVALID_UPLOAD_PARTS` (per `phase-03-videos/TD-02`)
3. Conferir o tamanho real — acima do limite, apagar o objeto, marcar `failed` com `FILE_TOO_LARGE` e lançar a exceção, sem enfileirar (per `phase-03-videos/TD-02`, `phase-03-videos/TD-08`)
4. Fazer a transição condicionada `uploading` → `processing`; com zero linhas afetadas, recarregar o vídeo: se foi removido por cancelamento ou limpeza, apagar o objeto e lançar `VIDEO_NOT_FOUND`; se outro `complete` venceu, seguir como repetição (per `phase-03-videos/TD-05`)
5. Enfileirar `process` depois da transição, com as opções de Events/Messages; vídeo já em `processing` vai direto a este passo, `ready` ou `failed` resulta em `VIDEO_NOT_UPLOADING`, e falha ao enfileirar vira `QUEUE_UNAVAILABLE` (per `phase-03-videos/TD-03`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideoUploadsService` | Unit: limite de tamanho, ramos da corrida, repetição, fila indisponível | `src/videos/video-uploads.service.spec.ts` |
| `VideoUploadsService` | Integration: Postgres, MinIO e Redis reais — transição, job único em chamadas repetidas e simultâneas | `src/videos/video-uploads.service.integration-spec.ts` |

**Dependencies:** SI-03.7 — upload iniciado

**Acceptance criteria:**

- Concluir um upload válido deixa o vídeo em `processing` e cria um job `process` com o `id` do vídeo
- Concluir duas vezes, em sequência ou ao mesmo tempo, resulta em um único job
- Um objeto acima do limite é apagado, o vídeo fica `failed` com `failure_reason = 'FILE_TOO_LARGE'` e nenhum job é criado
- Uma lista com `etag` divergente resulta em `INVALID_UPLOAD_PARTS`, e o vídeo continua em `uploading`
- Com a fila fora do ar, a chamada falha com `QUEUE_UNAVAILABLE`; repetida com a fila de volta, o job é criado

---

### SI-03.9 — Implementar Cancelamento e Expiração de Uploads

**Description:** Remove o rascunho e as partes de um upload cancelado ou abandonado, sem atingir um vídeo cuja conclusão já foi aceita.

**Technical actions:**

1. Implementar em `VideoUploadsService` a remoção comum — `DELETE` condicionado a `processing_status = 'uploading'`; só com a linha removida, e antes do commit, abortar o multipart (tolerando que não exista mais) e apagar o objeto, se houver; se o storage falhar, o rollback mantém o registro e a remoção pode ser repetida (per `phase-03-videos/TD-05`)
2. Implementar `cancel` — só para o dono; zero linhas removidas resulta em `VIDEO_NOT_UPLOADING` ou, se o vídeo sumiu, `VIDEO_NOT_FOUND` (per `phase-03-videos/TD-05`)
3. Implementar `expireStaleUploads` — aplica a remoção aos vídeos em `uploading` com `created_at` há mais de 24h; a falha em um deles é registrada em log e não interrompe os demais (per `phase-03-videos/TD-05`)
4. Exportar `VideoUploadsService` do `VideosModule`, para uso pelo worker

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideoUploadsService` | Unit: ramos do cancelamento, falha isolada na expiração | `src/videos/video-uploads.service.spec.ts` |
| `VideoUploadsService` | Integration: Postgres e MinIO reais — remoção, janela de 24h, corrida com `complete` | `src/videos/video-uploads.service.integration-spec.ts` |

**Dependencies:** SI-03.8 — corrida com a conclusão

**Acceptance criteria:**

- Cancelar um upload em andamento remove o registro de `videos` e o multipart do storage
- Cancelar um vídeo em `processing` resulta em `VIDEO_NOT_UPLOADING`, e o vídeo é mantido
- A expiração remove um upload iniciado há 25h e mantém um iniciado há 23h
- Quando conclusão e cancelamento ocorrem juntos, só um deles tem efeito: o vídeo fica em `processing` com o objeto intacto, ou não restam registro nem objeto

---

### SI-03.10 — Expor Endpoint de Iniciação do Upload

**Route:** POST /videos
**Test Specs:** see `nestjs-project/specs/videos-initiate-upload.plan.md`
**Authorization:** Authenticated

**Description:** Expõe a iniciação do upload e estabelece o controller de vídeos.

**Technical actions:**

1. Criar `src/videos/dto/initiate-upload.dto.ts` — `filename`, `content_type` e `size` com as restrições do contrato `POST /videos` (per `phase-02-auth/TD-06`, `phase-03-videos/TD-02`)
2. Criar `src/videos/dto/initiate-upload-response.dto.ts` com os campos da resposta 201
3. Criar `src/videos/videos.controller.ts` com `POST /videos`, documentado com decorators OpenAPI (per `openapi-docs-nestjs/TD-01`), e registrá-lo no `VideosModule`
4. Anotar o controller com `@SkipThrottle()` — o `ThrottlerGuard` é global e o limite de 10 req/min foi decidido só para autenticação (per `phase-02-auth/TD-08`)

**Tests:** _(empty — contrato HTTP coberto pelo E2E autorado via /plan-test-specs)_

**Dependencies:** SI-03.7 — serviço de iniciação

**Acceptance criteria:**

- `POST /videos` com `filename`, `content_type` e `size` válidos retorna `201` com `public_id` de 11 caracteres, `processing_status: "uploading"` e `publication_status: "draft"`
- `POST /videos` com `content_type: "video/x-matroska"` retorna `400` com `error: "VALIDATION_ERROR"`
- `POST /videos` com `size: 10737418241` retorna `400`, e com `10737418240` retorna `201`
- `POST /videos` sem token retorna `401`
- A resposta não contém `upload_id` nem a chave do objeto
- Mais de 10 chamadas no mesmo minuto não retornam `429`

---

### SI-03.11 — Expor Endpoints de Partes do Upload

**Route:** POST /videos/:publicId/upload/part-urls, GET /videos/:publicId/upload/parts
**Test Specs:** see `nestjs-project/specs/videos-upload-parts.plan.md`
**Authorization:** Owner

**Description:** Expõe a assinatura das partes e a listagem usada para retomar um upload interrompido.

**Technical actions:**

1. Criar `src/videos/dto/sign-parts.dto.ts` — `part_numbers` com 1 a 100 itens únicos, de 1 a 10000 (per `phase-03-videos/TD-02`)
2. Criar os DTOs de resposta das duas rotas em `src/videos/dto/`
3. Criar `src/videos/video-uploads.controller.ts` em `videos/:publicId/upload` com as duas rotas, `@SkipThrottle()` e decorators OpenAPI, e registrá-lo no `VideosModule` (per `openapi-docs-nestjs/TD-01`)

**Tests:** _(empty — contrato HTTP coberto pelo E2E autorado via /plan-test-specs)_

**Dependencies:** SI-03.10 — o upload é iniciado por essa rota

**Acceptance criteria:**

- `POST /videos/:publicId/upload/part-urls` com `part_numbers: [1, 2]` retorna `200` com duas URLs do host público do storage e `expires_in: 900`
- `POST /videos/:publicId/upload/part-urls` com lista vazia, repetida ou com mais de 100 itens retorna `400`
- `GET /videos/:publicId/upload/parts` retorna `200` só com as partes já enviadas
- As duas rotas retornam `404` com `error: "VIDEO_NOT_FOUND"` para outro usuário autenticado
- As duas rotas retornam `409` com `error: "VIDEO_NOT_UPLOADING"` quando o vídeo já saiu de `uploading`

---

### SI-03.12 — Expor Endpoints de Conclusão e Cancelamento

**Route:** POST /videos/:publicId/upload/complete, DELETE /videos/:publicId/upload
**Test Specs:** see `nestjs-project/specs/videos-upload-outcome.plan.md`
**Authorization:** Owner

**Description:** Expõe os dois desfechos possíveis de um upload em andamento.

**Technical actions:**

1. Criar `src/videos/dto/complete-upload.dto.ts` — `parts` com 1 a 10000 itens de `part_number` único e `etag`, com validação aninhada (per `phase-03-videos/TD-02`)
2. Criar `src/videos/dto/complete-upload-response.dto.ts` com `public_id` e `processing_status`
3. Acrescentar as rotas ao `VideoUploadsController`, com `202` na conclusão e `204` no cancelamento, e decorators OpenAPI para cada erro do contrato (per `openapi-docs-nestjs/TD-01`)
4. Conferir que o corpo com 10000 partes cabe no limite do parser JSON e, se não couber, ampliar o limite só nessa rota

**Tests:** _(empty — contrato HTTP coberto pelo E2E autorado via /plan-test-specs)_

**Dependencies:** SI-03.8 — conclusão; SI-03.9 — cancelamento; SI-03.11 — controller de upload

**Acceptance criteria:**

- `POST /videos/:publicId/upload/complete` com todas as partes retorna `202` com `processing_status: "processing"`; repetida, retorna `202` de novo
- `POST /videos/:publicId/upload/complete` com `etag` divergente retorna `422` com `error: "INVALID_UPLOAD_PARTS"`
- `POST /videos/:publicId/upload/complete` com `parts` ausente retorna `400`
- `DELETE /videos/:publicId/upload` retorna `204`, e em seguida `GET /videos/:publicId/upload/parts` retorna `404`
- `DELETE /videos/:publicId/upload` com o vídeo em `processing` retorna `409`
- As duas rotas retornam `401` sem token e `404` para outro usuário autenticado

---

### SI-03.13 — Implementar VideoDeliveryService

**Description:** Emite as URLs temporárias de streaming, download e thumbnail para quem pode ver o vídeo.

**Technical actions:**

1. Criar `src/videos/video-delivery.service.ts` — resolve o acesso com `VideosService.findVisible` e só depois confere o estado, lançando `VIDEO_NOT_READY` fora de `ready` (per `phase-03-videos/TD-07`)
2. Emitir as URLs de streaming e thumbnail com o endpoint público e expiração de 3600 s (per `phase-03-videos/TD-07`, `phase-03-videos/TD-10`)
3. Emitir a URL de download com `ResponseContentDisposition` do tipo `attachment` e o `original_filename` codificado, para que acentos, aspas e quebras de linha não corrompam o header (per `phase-03-videos/TD-07`)
4. Registrar o serviço no `VideosModule`

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideoDeliveryService` | Unit: ordem acesso → estado, codificação do nome do arquivo | `src/videos/video-delivery.service.spec.ts` |
| `VideoDeliveryService` | Integration: Postgres e MinIO reais — as três URLs são acessíveis | `src/videos/video-delivery.service.integration-spec.ts` |

**Dependencies:** SI-03.3 — storage; SI-03.5 — regra de acesso

**Acceptance criteria:**

- A URL de streaming de um vídeo `ready` atende `Range` com `206`
- A URL de download responde com `Content-Disposition: attachment` e recupera `férias "2026".mp4` como nome do arquivo
- Um não dono que pede um `draft` ainda em `processing` recebe `VIDEO_NOT_FOUND`, não `VIDEO_NOT_READY`

---

### SI-03.14 — Expor Endpoints de Consulta e Entrega

**Route:** GET /videos/:publicId, GET /videos/:publicId/stream-url, GET /videos/:publicId/download-url, GET /videos/:publicId/thumbnail-url
**Test Specs:** see `nestjs-project/specs/videos-delivery.plan.md`
**Authorization:** Anonymous para `published`; Owner para `draft`

**Description:** Expõe pela URL única do vídeo o seu estado, os metadados e as URLs de streaming, download e thumbnail.

**Technical actions:**

1. Criar `src/videos/dto/video-response.dto.ts` (campos de `GET /videos/:publicId`) e `src/videos/dto/media-url-response.dto.ts` (`url`, `expires_in`), com `@ApiProperty` nos campos anuláveis
2. Acrescentar `GET /videos/:publicId` ao `VideosController` com `@OptionalAuth()` (per `phase-03-videos/TD-05`, `phase-03-videos/TD-06`)
3. Acrescentar as três rotas de URL com `@OptionalAuth()` (per `phase-03-videos/TD-07`)
4. Documentar as quatro rotas com decorators OpenAPI, indicando que o token é opcional (per `openapi-docs-nestjs/TD-01`)

**Tests:** _(empty — contrato HTTP coberto pelo E2E autorado via /plan-test-specs)_

**Dependencies:** SI-03.6 — autenticação opcional; SI-03.10 — controller; SI-03.13 — serviço de entrega

**Acceptance criteria:**

- `GET /videos/:publicId` pelo dono retorna `200` com `processing_status` em qualquer estado, sem `upload_id` nem chaves do storage
- As quatro rotas, num vídeo `draft`, retornam `404` para anônimo e para outro usuário
- As quatro rotas, num vídeo `published` e `ready`, retornam `200` sem token
- `GET /videos/:publicId/stream-url` pelo dono de um vídeo em `processing` retorna `409` com `error: "VIDEO_NOT_READY"`
- `GET /videos/:publicId/stream-url` num vídeo `ready` retorna `200` com `url` e `expires_in: 3600`
- As quatro rotas com token expirado retornam `401`

---

### SI-03.15 — Implementar MediaService com FFmpeg

**Description:** Extrai metadados e um frame lendo o arquivo por URL, sem baixá-lo inteiro, e distingue arquivo inválido de falha passageira.

**Technical actions:**

1. Criar `src/media/media.service.ts` e `src/media/media.module.ts` — executa `ffprobe` e `ffmpeg` com `child_process.spawn`, sem shell, com tempo limite (per `phase-03-videos/TD-09`)
2. Implementar `probe` — `ffprobe` com saída JSON; devolve duração, largura, altura, codec de vídeo, codec de áudio (nulo sem áudio), bitrate e tamanho (per `phase-03-videos/TD-09`)
3. Implementar `extractFrame` — JPEG do frame a 10% da duração, devolvido em memória (per `phase-03-videos/TD-09`)
4. Restringir a entrada — só os demuxers dos formatos aceitos e só os protocolos necessários para ler a URL, para que um arquivo malicioso (uma playlist, por exemplo) não faça o worker acessar outros endereços ou arquivos locais; sem stream de vídeo, sem duração, ou contêiner Matroska com codec fora do WebM, lançar `InvalidMediaError` (per `phase-03-videos/TD-02`)
5. Classificar as falhas — dado inválido vira `InvalidMediaError`, o resto é transitório; remover a URL presignada de mensagens de erro e logs (per `phase-03-videos/TD-08`, `phase-03-videos/TD-09`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `MediaService` | Unit: leitura do JSON do `ffprobe`, classificação de falhas, remoção da URL | `src/media/media.service.spec.ts` |
| `MediaService` | Integration: FFmpeg real com vídeos gerados no próprio teste, servidos pelo MinIO | `src/media/media.service.integration-spec.ts` |
| `MediaModule` | Unit: compilação do módulo | `src/media/media.module.spec.ts` |

**Dependencies:** SI-03.1 — FFmpeg na imagem; SI-03.3 — URL interna do storage

**Acceptance criteria:**

- Um MP4 de 5 s com áudio resulta em duração próxima de 5, dimensões corretas e os dois codecs preenchidos
- Um vídeo sem áudio resulta em `audio_codec` nulo
- MP4, WebM e MOV válidos são aceitos; texto renomeado para `.mp4`, arquivo só com áudio e playlist HLS são recusados como mídia inválida
- A thumbnail gerada é um JPEG válido, inclusive num vídeo de 1 s
- Nenhum log ou mensagem de erro contém a assinatura da URL

---

### SI-03.16 — Implementar Processamento do Vídeo

**Description:** Consome o job de processamento, grava metadados e thumbnail, e leva o vídeo a `ready` ou `failed`.

**Technical actions:**

1. Criar `src/video-processing/video-processing.service.ts` com `process` — ignora vídeo inexistente ou fora de `processing`; assina a URL interna, extrai metadados e frame, grava `videos/{id}/thumbnail.jpg` e faz a transição condicionada para `ready` com os metadados e `thumbnail_key`, sem tocar em `publication_status` (per `phase-03-videos/TD-05`, `phase-03-videos/TD-09`, `phase-03-videos/TD-10`)
2. Implementar `markFailed` — transição condicionada para `failed` com o `failure_reason`, mantendo o original no storage (per `phase-03-videos/TD-08`)
3. Criar `src/video-processing/video.processor.ts` — `@Processor('video-processing')` que delega ao serviço e converte `InvalidMediaError` em `UnrecoverableError` (per `phase-03-videos/TD-03`, `phase-03-videos/TD-08`)
4. Tratar o evento `failed` do worker — só na falha definitiva (`job.finishedOn` preenchido) chamar `markFailed` com `INVALID_MEDIA` ou `PROCESSING_ERROR`; tratar pelo evento, e não dentro do `process`, cobre também o job travado por queda do worker (per `phase-03-videos/TD-08`)
5. Criar `src/video-processing/video-processing.module.ts`, que importa `VideosModule`, `StorageModule` e `MediaModule` e nunca é importado pelo `AppModule`, para a API não consumir jobs (per `phase-03-videos/TD-04`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideoProcessingService` | Unit: vídeo ausente ou fora de estado, ordem das gravações | `src/video-processing/video-processing.service.spec.ts` |
| `VideoProcessingService` | Integration: Postgres, MinIO e FFmpeg reais — até `ready` | `src/video-processing/video-processing.service.integration-spec.ts` |
| `VideoProcessor` | Unit: conversão de erro, falha intermediária e definitiva | `src/video-processing/video.processor.spec.ts` |
| `VideoProcessor` | Integration: Redis real — job consumido, falha permanente sem repetição, falha transitória com 3 tentativas (espera reduzida no teste) | `src/video-processing/video.processor.integration-spec.ts` |
| `VideoProcessingModule` | Unit: compilação do módulo | `src/video-processing/video-processing.module.spec.ts` |

**Dependencies:** SI-03.8 — job enfileirado; SI-03.15 — extração de mídia

**Acceptance criteria:**

- Um vídeo válido em `processing` termina em `ready` com duração, dimensões, codecs, bitrate e tamanho gravados, e a thumbnail existe no storage
- Um arquivo que não é vídeo termina em `failed` com `failure_reason = 'INVALID_MEDIA'` após uma única tentativa, e o original continua no storage
- Uma falha transitória que persiste termina em `failed` com `failure_reason = 'PROCESSING_ERROR'` após 3 tentativas; entre elas o vídeo continua em `processing`
- Um vídeo com `publication_status = 'published'` continua `published` depois do processamento
- Entregar o mesmo job duas vezes não altera um vídeo já em `ready`

---

### SI-03.17 — Agendar Limpeza de Uploads Abandonados

**Description:** Executa periodicamente a expiração dos uploads com mais de 24h.

**Technical actions:**

1. Criar `src/video-processing/upload-cleanup.processor.ts` — `@Processor('upload-cleanup')` que chama `VideoUploadsService.expireStaleUploads` (per `phase-03-videos/TD-05`)
2. Criar `src/video-processing/upload-cleanup.scheduler.ts` — em `onApplicationBootstrap`, registra o job `expire-uploads` com `upsertJobScheduler` a cada 3600000 ms (per `phase-03-videos/TD-03`, `phase-03-videos/TD-05`)
3. Registrar a fila `upload-cleanup`, o processor e o scheduler no `VideoProcessingModule`

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `UploadCleanupProcessor` | Integration: Postgres e MinIO reais — job remove o upload vencido | `src/video-processing/upload-cleanup.processor.integration-spec.ts` |
| `UploadCleanupScheduler` | Integration: Redis real — registro repetido mantém um único agendamento | `src/video-processing/upload-cleanup.scheduler.integration-spec.ts` |

**Dependencies:** SI-03.9 — expiração; SI-03.16 — `VideoProcessingModule`

**Acceptance criteria:**

- Um upload em `uploading` iniciado há mais de 24h deixa de existir no banco e no storage após a execução do job
- Reiniciar o worker não cria um segundo agendamento `expire-uploads`
- Vídeos em `processing`, `ready` ou `failed` com mais de 24h são mantidos

---

### SI-03.18 — Subir o Worker em Container Próprio

**Description:** Dá ao processamento um processo e um container separados da API, que sobem junto com o backend.

**Technical actions:**

1. Criar `src/worker.module.ts` — importa `CoreModule`, `UsersModule` (a relação de `Channel` exige `User` registrado) e `VideoProcessingModule` (per `phase-03-videos/TD-04`)
2. Criar `src/worker.ts` — `NestFactory.createApplicationContext(WorkerModule)` com shutdown hooks, sem porta HTTP (per `phase-03-videos/TD-04`)
3. Acrescentar os scripts `start:worker:dev` (via `ts-node`, porque dois `nest --watch` com `deleteOutDir` apagariam o `dist` um do outro) e `start:worker:prod` ao `package.json`
4. Criar o serviço `video-worker` em `nestjs-project/compose.yaml` — mesma imagem e volume da API, comando `node -r ts-node/register …` (sem `npm run`, para o SIGTERM chegar ao worker e o job em andamento terminar), `init: true` e `stop_grace_period: 6m`, dependente de `db`, `minio` e `redis` saudáveis, com `restart: unless-stopped` para aguardar o primeiro `npm install` (per `phase-03-videos/TD-04`)
5. Alterar `scripts/up.sh` — reiniciar `video-worker` depois do `npm install` e das migrations e falhar se ele não ficar no ar

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `WorkerModule` | Unit: compilação do módulo | `src/worker.module.spec.ts` |

**Dependencies:** SI-03.16 — processamento; SI-03.17 — limpeza

**Acceptance criteria:**

- Depois de `scripts/up.sh`, `docker compose ps` mostra `video-worker` em execução, inclusive num clone sem `node_modules`
- Com a stack no ar, um vídeo enviado pelas rotas de upload chega a `ready` sem intervenção, e `GET /videos/:publicId` mostra a duração
- Com `video-worker` parado, `POST /videos/:publicId/upload/complete` retorna `202`, e o vídeo é processado quando o worker volta
- Durante o processamento, `GET /` na API continua respondendo `200`

---

### SI-03.19 — Atualizar Contrato OpenAPI e Documentação

**Description:** Deixa o contrato exportado e a documentação iguais ao que o código faz.

**Technical actions:**

1. Exportar `nestjs-project/openapi.json` com `npm run openapi:export` (per `openapi-docs-nestjs/TD-02`)
2. Atualizar o `CLAUDE.md` da raiz — fila definida, serviços novos, URLs e comportamento dos scripts; e a fila ainda marcada como TBD em `docs/diagrams/software-arch.mermaid`
3. Atualizar `nestjs-project/CLAUDE.md` — módulos de vídeo, endpoints, fila, worker, storage, variáveis de ambiente, verificação dos serviços e isolamento da suíte de testes
4. Atualizar `README.md` e `nestjs-project/README.md` com os serviços e as variáveis novas
5. Registrar `@OptionalAuth()` em `.claude/rules/nestjs-controllers.md`, ao lado de `@Public()`

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `exportSpec` | Integration: rotas de vídeo presentes, com resumo e segurança declarados | `src/openapi-export.integration-spec.ts` |

**Dependencies:** SI-03.12 — endpoints de upload; SI-03.14 — endpoints de entrega; SI-03.18 — worker

**Acceptance criteria:**

- `nestjs-project/openapi.json` contém as 9 operações de API Contracts, com cada status de erro documentado
- Exportar o contrato de novo não gera diferença no arquivo versionado
- Seguindo só o `README.md`, um clone novo sobe API, banco, storage, fila e worker

---

## Technical Specifications

### Data Model

#### Video

Tabela `videos`.

| Field | Type | Constraints |
|-------|------|-------------|
| id | uuid | PK; gerado pela aplicação antes do insert, porque compõe a chave do objeto (`phase-03-videos/TD-10`) |
| public_id | varchar(11) | unique, not null — `crypto.randomBytes(8)` em base64url (`phase-03-videos/TD-06`) |
| channel_id | uuid | FK → `channels.id`, not null |
| title | varchar(255) | not null — nome do arquivo sem a extensão; a edição é da Fase 04 |
| original_filename | varchar(255) | not null — nome usado no download (`phase-03-videos/TD-10`) |
| processing_status | enum `uploading` \| `processing` \| `ready` \| `failed` | not null, default `uploading` (`phase-03-videos/TD-05`) |
| publication_status | enum `draft` \| `published` | not null, default `draft` (`phase-03-videos/TD-05`) |
| failure_reason | varchar(50) | nullable — preenchido só em `failed` (`phase-03-videos/TD-08`) |
| upload_id | text | nullable — identificador do multipart no storage; nunca sai em resposta da API |
| original_key | varchar(255) | not null — `videos/{id}/original` (`phase-03-videos/TD-10`) |
| thumbnail_key | varchar(255) | nullable — `videos/{id}/thumbnail.jpg`, preenchido pelo worker (`phase-03-videos/TD-10`) |
| duration_seconds | double precision | nullable, preenchido pelo worker (`phase-03-videos/TD-09`) |
| width | integer | nullable, preenchido pelo worker |
| height | integer | nullable, preenchido pelo worker |
| video_codec | varchar(50) | nullable, preenchido pelo worker |
| audio_codec | varchar(50) | nullable — continua nulo quando não há áudio |
| bitrate | bigint | nullable, em bits por segundo; exposto como `number` |
| size_bytes | bigint | nullable, preenchido pelo worker; exposto como `number` |
| created_at | timestamp | `@CreateDateColumn` — também marca o início do upload para a expiração de 24h |
| updated_at | timestamp | `@UpdateDateColumn` |

**Relations:** `Channel` has many `Video` (one-to-many), com os dois lados declarados (`Channel.videos` e `Video.channel`).

**Indexes:** unique em `public_id`; índice em `channel_id`; índice composto em `(processing_status, created_at)` para a limpeza de uploads abandonados.

**Transições de `processing_status`:**

| De | Para | Quem | Condição |
|----|------|------|----------|
| — | `uploading` | API, na iniciação | multipart criado no storage |
| `uploading` | `processing` | API, no `complete` | objeto montado e dentro do limite |
| `uploading` | `failed` | API, no `complete` | objeto acima de 10 × 2³⁰ bytes (`FILE_TOO_LARGE`) |
| `uploading` | _(linha removida)_ | API, no cancelamento; worker, na limpeza de 24h | — |
| `processing` | `ready` | worker | metadados e thumbnail gravados |
| `processing` | `failed` | worker | falha permanente ou tentativas esgotadas |

Toda transição é um `UPDATE` ou `DELETE` condicionado ao estado de origem: zero linhas afetadas significa que outro ator venceu a corrida (`phase-03-videos/TD-05`). O worker nunca escreve `publication_status`.

**Valores de `failure_reason`:** `FILE_TOO_LARGE` (acima do limite), `INVALID_MEDIA` (não é um vídeo num dos formatos aceitos), `PROCESSING_ERROR` (tentativas esgotadas).

### API Contracts

Em todas as rotas, `:publicId` é o `public_id` do vídeo. As rotas de upload exigem `Authorization: Bearer {access_token}`. As de leitura aceitam o token de forma opcional: sem ele, a chamada é anônima; com token inválido ou expirado, a resposta é 401, para o cliente renovar a sessão em vez de receber um 404 enganoso no próprio rascunho.

#### POST /videos (SI-03.10)

**Request headers:**
- Authorization: Bearer {access_token}
- Content-Type: application/json

**Request body:**
- filename: string, required — 1 a 255 caracteres
- content_type: string, required — `video/mp4`, `video/webm` ou `video/quicktime`
- size: integer, required — de 1 a 10737418240 bytes (10 × 2³⁰)

**Response 201:**
- public_id: string (11 caracteres)
- title: string
- processing_status: `uploading`
- publication_status: `draft`
- part_size: integer — tamanho em bytes de cada parte, exceto a última (67108864, 64 MiB)
- part_count: integer — `ceil(size / part_size)`

**Error responses:**
- 400 VALIDATION_ERROR: campo ausente ou inválido, formato fora da lista ou `size` acima do limite
- 401: access token ausente ou inválido
- 404 CHANNEL_NOT_FOUND: o usuário do token não tem canal

---

#### POST /videos/:publicId/upload/part-urls (SI-03.11)

**Request headers:**
- Authorization: Bearer {access_token}
- Content-Type: application/json

**Request body:**
- part_numbers: integer[], required — 1 a 100 itens, sem repetição, cada um de 1 a 10000

**Response 200:**
- parts: array de { part_number: integer, url: string }
- expires_in: integer — segundos (900)

O cliente envia cada parte com `PUT` na `url` e guarda o header `ETag` da resposta do storage.

**Error responses:**
- 400 VALIDATION_ERROR: `part_numbers` ausente ou inválido
- 401: access token ausente ou inválido
- 404 VIDEO_NOT_FOUND: vídeo inexistente ou de outro dono
- 409 VIDEO_NOT_UPLOADING: o vídeo não está em `uploading`

---

#### GET /videos/:publicId/upload/parts (SI-03.11)

Usado para retomar um upload interrompido.

**Request headers:**
- Authorization: Bearer {access_token}

**Response 200:**
- parts: array de { part_number: integer, etag: string, size: integer } — partes já recebidas pelo storage
- part_size: integer

**Error responses:**
- 401: access token ausente ou inválido
- 404 VIDEO_NOT_FOUND: vídeo inexistente ou de outro dono
- 409 VIDEO_NOT_UPLOADING: o vídeo não está em `uploading`
- 410 UPLOAD_EXPIRED: o storage já descartou o multipart

---

#### POST /videos/:publicId/upload/complete (SI-03.12)

**Request headers:**
- Authorization: Bearer {access_token}
- Content-Type: application/json

**Request body:**
- parts: array, required — 1 a 10000 itens { part_number: integer de 1 a 10000, etag: string não vazia }, com `part_number` sem repetição

**Response 202:**
- public_id: string
- processing_status: `processing`

Repetir a chamada com o vídeo já em `processing` devolve o mesmo 202 e reenfileira sem duplicar o job.

**Error responses:**
- 400 VALIDATION_ERROR: `parts` ausente ou inválido
- 401: access token ausente ou inválido
- 404 VIDEO_NOT_FOUND: vídeo inexistente ou de outro dono
- 409 VIDEO_NOT_UPLOADING: o vídeo já está em `ready` ou `failed`
- 410 UPLOAD_EXPIRED: o storage já descartou o multipart e não há objeto montado
- 413 FILE_TOO_LARGE: o objeto real passa de 10 × 2³⁰ bytes; ele é apagado e o vídeo fica `failed`
- 422 INVALID_UPLOAD_PARTS: o storage recusou a lista (parte inexistente, `etag` divergente ou parte intermediária menor que o mínimo); o vídeo continua em `uploading`
- 503 QUEUE_UNAVAILABLE: a fila está fora do ar; o vídeo fica em `processing` e repetir a chamada enfileira o job

---

#### DELETE /videos/:publicId/upload (SI-03.12)

**Request headers:**
- Authorization: Bearer {access_token}

**Response 204:** No content. O multipart é abortado e o rascunho é removido.

**Error responses:**
- 401: access token ausente ou inválido
- 404 VIDEO_NOT_FOUND: vídeo inexistente ou de outro dono
- 409 VIDEO_NOT_UPLOADING: o vídeo não está em `uploading`

---

#### GET /videos/:publicId (SI-03.14)

**Request headers:**
- Authorization: Bearer {access_token}, opcional

**Response 200:**
- public_id: string
- title: string
- processing_status: `uploading` | `processing` | `ready` | `failed`
- publication_status: `draft` | `published`
- failure_reason: string | null
- duration_seconds: number | null
- width: integer | null
- height: integer | null
- video_codec: string | null
- audio_codec: string | null
- bitrate: integer | null
- size_bytes: integer | null
- created_at: string (date-time)

Devolve 200 em qualquer `processing_status`: é por aqui que o dono acompanha o processamento.

**Error responses:**
- 401: access token presente e inválido
- 404 VIDEO_NOT_FOUND: vídeo inexistente, ou `draft` pedido por quem não é o dono

---

#### GET /videos/:publicId/stream-url (SI-03.14)

**Request headers:**
- Authorization: Bearer {access_token}, opcional

**Response 200:**
- url: string — URL presignada de GET; o storage atende requisições com `Range`
- expires_in: integer — segundos (3600)

**Error responses:**
- 401: access token presente e inválido
- 404 VIDEO_NOT_FOUND: vídeo inexistente, ou `draft` pedido por quem não é o dono
- 409 VIDEO_NOT_READY: quem pede tem acesso, mas o vídeo não está `ready`

---

#### GET /videos/:publicId/download-url (SI-03.14)

Mesmos headers, campos de resposta e erros de `GET /videos/:publicId/stream-url`. A `url` responde com `Content-Disposition: attachment` e o `original_filename`.

---

#### GET /videos/:publicId/thumbnail-url (SI-03.14)

Mesmos headers, campos de resposta e erros de `GET /videos/:publicId/stream-url`. A `url` aponta para o JPEG da thumbnail.

### Authorization Matrix

| Endpoint | Anonymous | Authenticated (não dono) | Owner |
|----------|-----------|--------------------------|-------|
| POST /videos | ✗ 401 | ✓ (vira dono) | ✓ |
| POST /videos/:publicId/upload/part-urls | ✗ 401 | ✗ 404 | ✓ |
| GET /videos/:publicId/upload/parts | ✗ 401 | ✗ 404 | ✓ |
| POST /videos/:publicId/upload/complete | ✗ 401 | ✗ 404 | ✓ |
| DELETE /videos/:publicId/upload | ✗ 401 | ✗ 404 | ✓ |
| GET /videos/:publicId — `draft` | ✗ 404 | ✗ 404 | ✓ |
| GET /videos/:publicId — `published` | ✓ | ✓ | ✓ |
| GET /videos/:publicId/{stream,download,thumbnail}-url — `draft` | ✗ 404 | ✗ 404 | ✓ |
| GET /videos/:publicId/{stream,download,thumbnail}-url — `published` | ✓ | ✓ | ✓ |

Dono é o usuário cujo canal é o `channel_id` do vídeo. O 404 para não donos não revela que o vídeo existe (`phase-03-videos/TD-07`). O acesso é decidido antes do estado: só quem tem acesso chega a receber 409.

### Error Catalog

O envelope `{ statusCode, error, message }` é o da Fase 02 (`phase-02-auth/TD-07`); o código vai no campo `error`.

| errorCode | HTTP | Trigger |
|-----------|------|---------|
| CHANNEL_NOT_FOUND | 404 | Iniciar upload com um usuário sem canal |
| VIDEO_NOT_FOUND | 404 | Vídeo inexistente, ou que quem pede não pode saber que existe |
| VIDEO_NOT_UPLOADING | 409 | Operação de upload num vídeo que já saiu de `uploading` |
| VIDEO_NOT_READY | 409 | Pedir URL de streaming, download ou thumbnail antes de `ready` |
| UPLOAD_EXPIRED | 410 | Multipart descartado pelo storage, sem objeto montado |
| FILE_TOO_LARGE | 413 | Objeto real acima de 10 × 2³⁰ bytes no `complete` |
| INVALID_UPLOAD_PARTS | 422 | Storage recusou a lista de partes no `complete` |
| QUEUE_UNAVAILABLE | 503 | Fila fora do ar ao enfileirar o processamento |
| VALIDATION_ERROR | 400 | DTO inválido (herdado da Fase 02) |

### Events/Messages

#### process (fila `video-processing`)

**Payload:**

```json
{ "videoId": "uuid" }
```

**Producer:** `VideoUploadsService`, na API (per `phase-03-videos/TD-03`)
**Consumer:** `VideoProcessor`, no container `video-worker` (per `phase-03-videos/TD-04`)
**Trigger:** `complete` aceito, depois do commit da transição para `processing`; também na repetição do `complete` enquanto o vídeo está em `processing`
**Job options:** `jobId` igual ao `id` do vídeo, `attempts: 3`, `backoff: { type: 'exponential', delay: 30000 }` (per `phase-03-videos/TD-03`, `phase-03-videos/TD-08`)
**Delivery semantics:** at-least-once (per `phase-03-videos/TD-03`). O consumidor ignora o job se o vídeo não existe ou não está em `processing`, e regravar a mesma chave de thumbnail é inofensivo
**Failure:** falha permanente usa `UnrecoverableError` e grava `failed` com `INVALID_MEDIA`; falha transitória repete, e esgotadas as tentativas grava `failed` com `PROCESSING_ERROR`. O original é mantido nos dois casos (per `phase-03-videos/TD-08`)

#### expire-uploads (fila `upload-cleanup`)

**Payload:**

```json
{}
```

**Producer:** job scheduler `expire-uploads`, registrado pelo worker ao subir, a cada 3600000 ms (per `phase-03-videos/TD-05`)
**Consumer:** `UploadCleanupProcessor`, no container `video-worker` (per `phase-03-videos/TD-04`)
**Trigger:** periódico; remove os vídeos em `uploading` com `created_at` há mais de 24h e aborta seus multiparts
**Delivery semantics:** at-least-once (per `phase-03-videos/TD-03`); cada remoção é atômica e pode ser repetida

---

## Dependency Map

```
SI-03.1 (root)
└── SI-03.2 — depends on SI-03.1 (o módulo conecta no Redis)
    ├── SI-03.3 — depends on SI-03.2 (configuração e SDK)
    └── SI-03.4 — depends on SI-03.2 (CoreModule e ambiente de teste)
        └── SI-03.5 — depends on SI-03.4 (entidade antes do serviço)

SI-03.6 (root, independent)

SI-03.3 + SI-03.5
├── SI-03.7 — iniciação e partes
│   ├── SI-03.8 — depends on SI-03.7 (upload iniciado)
│   │   └── SI-03.9 — depends on SI-03.8 (corrida com a conclusão)
│   └── SI-03.10 — depends on SI-03.7 (serviço antes do endpoint)
│       └── SI-03.11 — depends on SI-03.10 (upload iniciado pela rota)
└── SI-03.13 — entrega

SI-03.8 + SI-03.9 + SI-03.11
└── SI-03.12 — endpoints de conclusão e cancelamento

SI-03.6 + SI-03.10 + SI-03.13
└── SI-03.14 — endpoints de consulta e entrega

SI-03.1 + SI-03.3
└── SI-03.15 — FFmpeg na imagem e URL interna do storage

SI-03.8 + SI-03.15
└── SI-03.16 — processamento

SI-03.9 + SI-03.16
└── SI-03.17 — limpeza periódica

SI-03.16 + SI-03.17
└── SI-03.18 — worker em container próprio

SI-03.12 + SI-03.14 + SI-03.18
└── SI-03.19 — contrato e documentação
```

A ordem numérica já é uma ordem de implementação válida.

---

## Deliverables

- [ ] SI-03.1 — Infra: Subir MinIO, Redis e FFmpeg no Compose
- [ ] SI-03.2 — Infra: Instalar Dependências, Configurar Namespaces e Extrair CoreModule
- [ ] SI-03.3 — Criar StorageModule
- [ ] SI-03.4 — Criar Entidade Video e Migration
- [ ] SI-03.5 — Implementar VideosService com ID Público e Regra de Acesso
- [ ] SI-03.6 — Suportar Autenticação Opcional no JwtAuthGuard
- [ ] SI-03.7 — Implementar Iniciação e Partes do Upload
- [ ] SI-03.8 — Implementar Conclusão do Upload e Enfileiramento
- [ ] SI-03.9 — Implementar Cancelamento e Expiração de Uploads
- [ ] SI-03.10 — Expor Endpoint de Iniciação do Upload
- [ ] SI-03.11 — Expor Endpoints de Partes do Upload
- [ ] SI-03.12 — Expor Endpoints de Conclusão e Cancelamento
- [ ] SI-03.13 — Implementar VideoDeliveryService
- [ ] SI-03.14 — Expor Endpoints de Consulta e Entrega
- [ ] SI-03.15 — Implementar MediaService com FFmpeg
- [ ] SI-03.16 — Implementar Processamento do Vídeo
- [ ] SI-03.17 — Agendar Limpeza de Uploads Abandonados
- [ ] SI-03.18 — Subir o Worker em Container Próprio
- [ ] SI-03.19 — Atualizar Contrato OpenAPI e Documentação

**Full test suites** (a partir de `nestjs-project/`):

- [ ] Backend tests pass (`docker compose exec nestjs-api npm test -- --runInBand`)
- [ ] E2E tests pass (`docker compose exec nestjs-api npm run test:e2e`)
- [ ] Type/compilation checks pass (`docker compose exec nestjs-api npx tsc --noEmit`)
- [ ] Lint passes (`docker compose exec nestjs-api npm run lint`)
- [ ] Project builds successfully (`docker compose exec nestjs-api npm run build`)
