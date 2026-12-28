# phase-03-videos — Progress

**Status:** completed
**SIs:** 19/19 completed

### SI-03.1 — Infra: Subir MinIO, Redis e FFmpeg no Compose
- **Status:** completed
- **Tests:** no tests
- **Observations:**
  - `redis:8.12.2-alpine` escolhida como tag fixa; o plano pedia só "tag de versão fixa".
  - `minio` guarda os objetos em volume anônimo, como o `db`: `docker compose down` seguido de `up` começa vazio; `scripts/down.sh` usa `stop` e preserva.

### SI-03.2 — Infra: Instalar Dependências, Configurar Namespaces e Extrair CoreModule
- **Status:** completed
- **Tests:** 8 passing
- **Observations:**
  - `ioredis` instalado em `^5.11.1`, e não `^6.2.0`: o `typeorm` 0.3.x declara o peer `ioredis@^5.0.4` e o npm recusa a 6. Decisão do usuário; plano e `library-refs.md` corrigidos.
  - `npm audit`: 108 vulnerabilidades antes e depois, nenhuma nas bibliotecas novas. Corrigir as antigas é outra tarefa.
  - `npm run lint` já falhava antes da fase, com erros em arquivos da fase 02. Os 3 de `env.validation.integration-spec.ts` foram corrigidos aqui.

### SI-03.3 — Criar StorageModule
- **Status:** completed
- **Tests:** 16 passing
- **Observations:**
  - A listagem de partes pagina por `IsTruncated`, e não com `paginateListParts`: o MinIO devolve `NextPartNumberMarker` até na última página, e o paginador do SDK nunca terminava.
  - A criação do bucket na subida da API passa a valer quando o `VideosModule` importar o `StorageModule` (SI-03.7); aqui foi verificada pelo teste de integração.

### SI-03.4 — Criar Entidade Video e Migration
- **Status:** completed
- **Tests:** 10 passing (vídeo, módulo e migrations); 119 passing nas suítes que usam as entidades
- **Observations:**
  - O `DROP TABLE ... CASCADE` em paralelo de `migrations.integration-spec.ts` entrava em deadlock com a nova FK e deixava o banco pela metade; virou um comando único.

### SI-03.5 — Implementar VideosService com ID Público e Regra de Acesso
- **Status:** completed
- **Tests:** 30 passing
- **Observations:**
  - `ChannelsService.createChannel` repete o insert dentro da mesma transação sem SAVEPOINT; numa colisão concorrente real o Postgres aborta a transação e a repetição falha. É anterior a esta fase e fica como tarefa separada.

### SI-03.6 — Suportar Autenticação Opcional no JwtAuthGuard
- **Status:** completed
- **Tests:** 10 passing
- **Observations:** none

### SI-03.7 — Implementar Iniciação e Partes do Upload
- **Status:** completed
- **Tests:** 28 passing
- **Observations:**
  - O teste unitário inclui `CHANNEL_NOT_FOUND` (usuário sem canal), que o plano não citava.
  - Com o `VideosModule` importando o `StorageModule`, a API criou o bucket `streamtube` ao subir (critério do SI-03.3).

### SI-03.8 — Implementar Conclusão do Upload e Enfileiramento
- **Status:** completed
- **Tests:** 46 passing (total dos dois arquivos de VideoUploadsService)
- **Observations:**
  - `enableOfflineQueue: false` só falha rápido se o Redis já esteve no ar; se a API sobe com ele fora, o `add` espera sem fim. O enfileiramento ganhou um limite de 5 s para também virar `QUEUE_UNAVAILABLE`.
  - A queda da fila é testada com o Redis real atrás de um proxy TCP derrubado no meio do teste.

### SI-03.9 — Implementar Cancelamento e Expiração de Uploads
- **Status:** completed
- **Tests:** 56 passing (total dos dois arquivos de VideoUploadsService)
- **Observations:** none

### SI-03.10 — Expor Endpoint de Iniciação do Upload
- **Status:** completed
- **Tests:** 5 passing — `test/videos-initiate-upload.e2e-spec.ts`
- **Observations:**
  - `test/videos-e2e.helper.ts` reúne o setup comum dos 4 E2E de vídeo.
  - O `openapi.json` versionado tem os DTOs de entrada sem campos (`properties: {}`), porque `openapi:export` roda por `ts-node`, sem o plugin do Swagger. Tratado no SI-03.19.

### SI-03.11 — Expor Endpoints de Partes do Upload
- **Status:** completed
- **Tests:** 5 passing — `test/videos-upload-parts.e2e-spec.ts`
- **Observations:** none

### SI-03.12 — Expor Endpoints de Conclusão e Cancelamento
- **Status:** completed
- **Tests:** 7 passing — `test/videos-upload-outcome.e2e-spec.ts`
- **Observations:**
  - O limite do parser JSON foi ampliado para 1 MB só na rota de conclusão, numa função usada pelo `main.ts` e pelo setup do E2E.
  - O Nest deixa de registrar o parser global se encontra outro middleware chamado `jsonParser`; o parser da rota fica dentro de uma função com outro nome, senão todas as demais rotas perdem o corpo.

### SI-03.13 — Implementar VideoDeliveryService
- **Status:** completed
- **Tests:** 23 passing
- **Observations:** none

### SI-03.14 — Expor Endpoints de Consulta e Entrega
- **Status:** completed
- **Tests:** 6 passing — `test/videos-delivery.e2e-spec.ts`
- **Observations:** none

### SI-03.15 — Implementar MediaService com FFmpeg
- **Status:** completed
- **Tests:** 39 passing — `src/media/media.service.spec.ts` (24), `src/media/media.service.integration-spec.ts` (14), `src/media/media.module.spec.ts` (1)
- **Observations:** none

### SI-03.16 — Implementar Processamento do Vídeo
- **Status:** completed
- **Tests:** 23 passing — `src/video-processing/video-processing.service.spec.ts` (7), `src/video-processing/video-processing.service.integration-spec.ts` (4), `src/video-processing/video.processor.spec.ts` (8), `src/video-processing/video.processor.integration-spec.ts` (3), `src/video-processing/video-processing.module.spec.ts` (1)
- **Observations:**
  - Se o Postgres estiver fora do ar durante as 3 tentativas e também no evento `failed`, o vídeo fica em `processing`: a falha é só registrada em log, e repetir o `complete` não reenfileira, porque o `jobId` já existe na fila. Fora do escopo do plano; exigiria uma rotina de reconciliação.

### SI-03.17 — Agendar Limpeza de Uploads Abandonados
- **Status:** completed
- **Tests:** 4 passing — `src/video-processing/upload-cleanup.processor.integration-spec.ts` (2), `src/video-processing/upload-cleanup.scheduler.integration-spec.ts` (2)
- **Observations:** none

### SI-03.18 — Subir o Worker em Container Próprio
- **Status:** completed
- **Tests:** 1 passing — `src/worker.module.spec.ts`; critérios de aceite conferidos com a stack no ar
- **Observations:**
  - `MAIL_FROM` do `.env.example` impedia o `docker compose` de ler o `.env` copiado dele; foi preciso pôr aspas para o critério do clone limpo valer.

### SI-03.19 — Atualizar Contrato OpenAPI e Documentação
- **Status:** completed
- **Tests:** 11 passing — `src/openapi-export.integration-spec.ts` (2 novos)
- **Observations:**
  - Os DTOs de requisição da autenticação continuam sem propriedades no `openapi.json`: o plugin do Swagger só roda no `nest build`, e o export usa `ts-node`. Os de vídeo foram declarados com `@ApiProperty`; os da Fase 02 ficaram como estavam.
  - `next-frontend/CLAUDE.md` cita o workflow `.github/workflows/openapi-freshness.yml` e a cópia `next-frontend/openapi.json`, que não existem no repositório.

### Verificação final
- **Suítes:** 352 testes unitários e de integração, 75 E2E (23 dos 4 arquivos de vídeo), todos passando
- **Checagens:** `tsc --noEmit`, `npm run lint` (0 erros) e `npm run build` limpos; `scripts/up.sh` executado por inteiro
- **Observations:**
  - Os 142 erros de lint da fase 02 foram corrigidos em commit separado, só com tipagem; sobra 1 aviso antigo em `auth.service.integration-spec.ts`.
