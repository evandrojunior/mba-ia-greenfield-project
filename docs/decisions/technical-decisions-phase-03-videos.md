---
scope_type: phase
related_phases: [3]
status: decided
date: 2026-12-28
scope_description: "Armazenamento de objetos, upload resumível de até 10GB, fila e worker de processamento (FFmpeg), modelo de estado, política de falha e ID público do vídeo, organização do bucket, e entrega por streaming/download."
---

# Technical Decisions — Phase 03: Upload e Processamento de Vídeos

_Subprojects in scope:_

- `nestjs-project/` — API (endpoints de upload, assinatura, pré-cadastro do vídeo, enfileiramento), entidade `Video`, worker de processamento.
- `next-frontend/` — Sem tela nem componente nas capabilities da Fase 03. Os TDs Cross-layer (02, 05, 06, 07) fixam os contratos que o frontend consumirá nas Fases 04/05; nenhuma decisão exclusiva de frontend em aberto.

**Decisões herdadas (não reabrir):** `next-frontend-config-base/TD-03` (Strict BFF: o browser só fala com Route Handlers; vídeos usam URLs do object storage, não a URL da API) e `phase-02-auth/TD-02, TD-03` (JWT próprio, guards customizados).

---

## TD-01: Object storage backend

**Scope:** Backend

**Capability:** Serviço de armazenamento de arquivos (vídeos e thumbnails)

**Context:** O diagrama prevê "S3 ou MinIO". Em dev, o storage roda no Docker Compose; o código usará o SDK S3 (`@aws-sdk/client-s3` + `s3-request-presigner`), então trocar de backend depois é só mudar endpoint/credenciais. A decisão é qual servidor S3-compatível rodar. Fato novo: o MinIO Community entrou em modo de manutenção em dez/2025 e deixou de publicar imagens oficiais (fontes divergem sobre datas; ver [It's FOSS](https://itsfoss.com/news/minio-moves-away-from-open-source/), [DEV: MinIO CE in 2026](https://dev.to/rosgluk/minio-ce-in-2026-retired-upstream-source-only-and-what-to-use-1k02)).

**Options:**

### Option A: MinIO (imagem fixada/comunitária)
- Servidor S3 mais conhecido; todo tutorial usa. Imagem oficial não pode mais ser baixada; é preciso usar build de terceiros.
- **Pros:** documentação abundante, console web, multipart/presign/CORS maduros.
- **Cons:** projeto sem manutenção nem patches de segurança; imagem de origem duvidosa no `compose.yaml`.

### Option B: SeaweedFS (modo `server -s3`)
- Um único container expõe API S3 (multipart, presigned, Range) com projeto ativo.
- **Pros:** mantido, bom para arquivos grandes, setup simples no Compose. Docs (Context7) confirmam `PutBucketCors`, CORS global via `-s3.allowedOrigins` e lifecycle `AbortIncompleteMultipartUpload` (limpa uploads abandonados).
- **Cons:** menos tutoriais; Range e presigned UploadPart não apareceram na documentação consultada e ainda precisam de spike.

### Option C: Garage
- S3 leve em Rust, ativo.
- **Pros:** muito leve, projeto saudável.
- **Cons:** exige inicializar o layout do cluster após subir (passo extra no `up.sh`); recursos S3 menos completos (lifecycle limitado).

**Recommendation:** Option A (MinIO) — o enunciado do exercício fixa o object storage em S3/MinIO, e o risco de falta de manutenção é aceitável num projeto que não será publicado. As imagens oficiais (`minio/minio` e `quay.io/minio/minio`) não podem mais ser baixadas (verificado em 2026-12-28): usar build comunitário com tag datada, candidato `pgsty/minio:RELEASE.2026-08-04T00-00-00Z` (amd64 e arm64), a conferir antes de adotar. CORS é global via `MINIO_API_CORS_ALLOW_ORIGIN` (não existe CORS por bucket). Uploads multipart incompletos expiram em 24h por padrão (`MINIO_API_STALE_UPLOADS_EXPIRY`), o que limita a janela de retomada. Sem a restrição do enunciado, a recomendação seria a Option B (SeaweedFS), por ser um projeto mantido.

**Decision:** A (MinIO)
**Libraries:** @aws-sdk/client-s3

---

## TD-02: Upload protocol and draft pre-registration flow

**Scope:** Cross-layer

**Capability:** Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance; Pré-cadastro automático do vídeo como rascunho ao iniciar o upload

**Context:** Os "Pontos de Atenção" exigem retomada após queda de conexão. O Strict BFF herdado (`next-frontend-config-base/TD-03`) impede o browser de falar com a API; só Route Handlers falam. Logo: ou os bytes passam pelo BFF/API (10GB proxied pelo Next), ou vão direto ao storage com URLs assinadas — o próprio TD-03 já prevê isso ("URLs presignadas do object storage"). Depende de TD-01. Vale também para o backend: o `POST` de iniciação cria o `Video` em rascunho.

**Options:**

### Option A: S3 multipart com URLs presignadas (direto ao storage)
- Browser → BFF → API: `initiate` (cria `Video` rascunho + `CreateMultipartUpload`), `sign-part` por parte, `list-parts` para retomar, `complete`. Bytes vão browser → storage. Cliente típico: Uppy `AwsS3` (multipart).
- **Pros:** API e BFF não carregam 10GB; retomada via `ListParts`; compatível com o Strict BFF; exige só um `NEXT_PUBLIC_*` (host do storage), já antecipado no TD-03.
- **Cons:** 4 endpoints a manter; o `S3Client` precisa de `endpoint` + `forcePathStyle: true` e as URLs saem de `getSignedUrl(UploadPartCommand)` (expiração padrão 900s); CORS no storage; URL assinada precisa do host público do storage, não do nome do serviço Docker (pegadinha com a regra de rede do `CLAUDE.md`); tamanho de parte deve respeitar limite de partes (10GB/10.000 → ≥ 1MB, na prática 16–64MB).

### Option B: tus via API (`@tus/server` + `@tus/s3-store`)
- API implementa o protocolo tus e grava em S3 por multipart; `onUploadFinish` dispara o enfileiramento.
- **Pros:** protocolo padrão, retomada nativa, um endpoint só, estado no S3.
- **Cons:** todo byte passa pela API e, pelo Strict BFF, pelo Next.js (proxy de PATCH de 10GB) — ou reabrir o TD-03 com `NEXT_PUBLIC_API_URL` + CORS; contraria "sem impacto na performance".

### Option C: tusd (servidor tus em Go) como serviço separado
- Container `tusd` grava no S3 e chama hooks HTTP na API.
- **Pros:** tira a carga da API, protocolo padrão.
- **Cons:** mais um container e hooks de autenticação; ainda exige browser → tusd direto (mesma exceção ao BFF) e novo serviço no Compose.

**Recommendation:** Option A — única que respeita o Strict BFF sem proxiar 10GB e mantém API/BFF fora do caminho dos bytes; o custo é o endpoint de assinatura e CORS, ambos pequenos e testáveis.

**Decision:** A (S3 multipart com URLs presignadas)
**Libraries:** @aws-sdk/client-s3, @aws-sdk/s3-request-presigner

**Revisions:**

- 2026-12-28 — Aceita só MP4, WebM e MOV, com limite de 10 × 2³⁰ bytes. A iniciação valida o formato e o tamanho declarados; o `complete` confere o tamanho real no storage e, se exceder o limite, apaga o objeto e marca o vídeo como `failed` com motivo, sem enfileirar o processamento. O `ffprobe` confirma no worker que o conteúdo é um vídeo num desses formatos; se não for, é falha permanente (TD-08). _Rationale:_ os bytes não passam pela API, então o que o cliente declara não basta para impor o limite; a lista fechada reduz o risco de aceitar arquivo que o navegador não reproduz (MOV ainda pode não tocar em todos, pois não há transcodificação).

---

## TD-03: Queue backend for background jobs

**Scope:** Backend

**Capability:** Serviço de processamento em segundo plano (filas)

**Context:** O diagrama deixa a fila "TBD". O NestJS 11 está instalado, e o banco é PostgreSQL. Os jobs são poucos e pesados (um por vídeo), com retry necessário. Depende de TD-04 (quem consome). O enunciado do desafio exige serviços de storage, fila e worker subindo no Compose e reprova a entrega sem uma fila real.

**Options:**

### Option A: BullMQ + Redis (`@nestjs/bullmq`)
- Fila sobre Redis, integração oficial no Nest ([docs](https://docs.nestjs.com/techniques/queues)).
- **Pros:** padrão de mercado; retries, backoff, prioridade, painel (Bull Board); aparece como serviço próprio no Compose; `bullmq` publica build CommonJS, compatível com o projeto.
- **Cons:** novo container Redis; enfileirar não é transacional com a escrita no Postgres. `@nestjs/bullmq` 12 é só ESM: usar a linha 11, compatível com o NestJS 11 instalado.

### Option B: pg-boss (sobre PostgreSQL)
- Fila nas tabelas do Postgres já existente; sem módulo oficial Nest (wrapper manual).
- **Pros:** zero infraestrutura nova; `send()` aceita a opção `db` para enfileirar na mesma transação do banco (e há worker `transactional`); retry/backoff embutidos.
- **Cons:** não aparece como serviço de fila no Compose, o que arrisca o critério do enunciado; wrapper manual; os adaptadores de ORM documentados (Knex, Kysely, Drizzle, Prisma) não incluem TypeORM, então seria preciso adaptar o `queryRunner` à interface `executeSql`; pacote só ESM (v12), o que exige conferir o suporte no Jest/ts-jest, já que o projeto compila para CommonJS; carga extra no banco.

### Option C: RabbitMQ (`@nestjs/microservices`)
- Broker de mensagens dedicado.
- **Pros:** entrega robusta, ack nativo.
- **Cons:** broker pesado para o volume; semântica de jobs (retry/delay) é manual.

**Recommendation:** Option A (BullMQ + Redis) — a fila sobe como serviço próprio no Compose, atendendo o enunciado sem depender de interpretação, com integração oficial no NestJS e retry/backoff prontos. O custo é um container a mais e a perda do enfileiramento transacional: o job só é enfileirado depois do commit, com `jobId` igual ao ID do vídeo (o BullMQ ignora um `add` com ID já existente), e repetir o `complete` reenfileira sem duplicar. Sem a restrição do enunciado, a recomendação seria a Option B (pg-boss), por dispensar infraestrutura nova.

**Decision:** A (BullMQ + Redis)
**Libraries:** @nestjs/bullmq@^11.0.5, bullmq, ioredis

---

## TD-04: Worker topology and FFmpeg packaging

**Scope:** Repo-wide

**Capability:** Processamento automático do vídeo após upload (extração de duração e metadados); Geração automática de thumbnail a partir de um frame do vídeo

**Context:** O diagrama traz o "Video Worker (FFmpeg)" como container separado. O `Dockerfile.dev` atual não tem FFmpeg. A decisão afeta Compose, imagem e estrutura do repo. Depende de TD-03 (consumidor da fila).

**Options:**

### Option A: Segundo entrypoint do mesmo projeto Nest (`nestjs-project/`), container próprio
- Mesmo código/entidades, `NestFactory.createApplicationContext` com módulo de worker; serviço `video-worker` no Compose, com imagem que inclui FFmpeg.
- **Pros:** reutiliza entidades, config e migrations; sem duplicar tipos; isola FFmpeg da API.
- **Cons:** imagem compartilhada (ou segundo Dockerfile) com FFmpeg; deploy acoplado ao da API.

### Option B: Worker dentro do processo da API
- Processador roda no mesmo container da API.
- **Pros:** nada novo no Compose.
- **Cons:** FFmpeg disputa CPU/memória com a API; contraria o diagrama e "sem impacto na performance".

### Option C: Novo subprojeto `video-worker/`
- Pacote independente com seu próprio `package.json`.
- **Pros:** isolamento total, escala independente.
- **Cons:** duplica entidade `Video`/acesso ao banco; overhead de monorepo para um estudo.

**Recommendation:** Option A — respeita o diagrama (container separado) sem duplicar o modelo de dados; a imagem do worker instala `ffmpeg` via apt.

**Decision:** A (segundo entrypoint do `nestjs-project`, container próprio)

---

## TD-05: Video state model (publication vs. processing)

**Scope:** Cross-layer

**Capability:** Pré-cadastro automático do vídeo como rascunho ao iniciar o upload; Processamento automático do vídeo após upload (extração de duração e metadados)

**Context:** O vídeo nasce "rascunho" no início do upload e depois passa por upload → processamento → pronto/falha. A Fase 04 adiciona rascunho → publicação e visibilidade pública/unlisted. O modelo escolhido vira coluna do banco, campo da API e badge do painel (Fase 04), então é contrato entre camadas.

**Options:**

### Option A: Um único enum `status`
- `draft | uploading | processing | ready | failed | published`.
- **Pros:** uma coluna, simples de ler.
- **Cons:** mistura dois eixos (processar × publicar); explode em combinações (ex.: publicado enquanto reprocessa; pronto mas ainda rascunho).

### Option B: Dois eixos ortogonais
- `processing_status` (`pending | uploading | processing | ready | failed`) + `publication_status` (`draft | published`); `visibility` entra na Fase 04.
- **Pros:** cada eixo evolui sozinho; regra "só publica se `ready`" fica explícita; worker mexe só em um eixo.
- **Cons:** duas colunas e uma invariante cruzada a validar.

**Recommendation:** Option B — a Fase 04 já exige publicação independente do processamento, e o worker atualiza apenas `processing_status`, sem pisar na decisão do usuário. Correspondência com o ciclo pedido no enunciado: rascunho = `publication_status: draft` desde a iniciação; processando = `processing_status: processing`, a partir do `complete`; pronto = `ready`; erro = `failed` (política em TD-08).

**Decision:** B (dois eixos: `processing_status` + `publication_status`)

**Revisions:**

- 2026-12-28 — O vídeo nasce com `processing_status: uploading`, porque o registro e o multipart são criados na mesma iniciação; o valor `pending`, citado na Option B, não é usado. O dono pode cancelar um upload em `uploading`: o multipart é abortado e o rascunho é removido. Um job periódico faz o mesmo com uploads iniciados há mais de 24h, mesma janela de expiração do storage (TD-01). Cancelamento e limpeza só agem sobre vídeos em `uploading`, com transição atômica no banco, para não remover um vídeo cujo `complete` já foi aceito. _Rationale:_ sem isso, o upload abandonado deixaria no banco um rascunho que não pode mais ser retomado.

---

## TD-06: Public video ID / unique URL scheme

**Scope:** Cross-layer

**Capability:** URL única por vídeo, sem conflito com outros vídeos

**Context:** O plano pede URL "curta e única que nunca conflite". O valor aparece no banco (coluna única), na API e na rota do frontend (`/watch/<id>`). Observação de compatibilidade: o `nestjs-project` compila para CommonJS (`module: nodenext`, sem `"type": "module"`), e o `nanoid` atual é só ESM — exige conferir o suporte no Jest/ts-jest antes de adotar.

**Options:**

### Option A: ID aleatório curto (nanoid, 11 caracteres) com índice único e retry em colisão
- Gerado na criação do rascunho.
- **Pros:** curto, não enumerável, independe da sequência do banco.
- **Cons:** dependência nova (possível atrito ESM/CJS); colisão teórica tratada por retry.

### Option B: UUID v4/v7 nativo (`crypto.randomUUID`)
- Mesmo identificador público e chave primária.
- **Pros:** sem dependência; colisão desprezível.
- **Cons:** 36 caracteres, URL longa, contraria "curta".

### Option C: Chave sequencial + hashids
- Ofusca o `serial` com um salt.
- **Pros:** unicidade garantida pelo banco; curto.
- **Cons:** reversível se o salt vazar; ID depende do INSERT; dependência extra.

**Recommendation:** Option A, gerando o ID com `crypto.randomBytes` em base64url (sem dependência, resolve o ESM) — curto, não enumerável e com unicidade garantida pelo índice único.

**Decision:** A (ID aleatório curto: `crypto.randomBytes(8)` em base64url, 11 caracteres, coluna `public_id` única ao lado da PK UUID, retry em colisão)

---

## TD-07: Video delivery — streaming and download

**Scope:** Cross-layer

**Capability:** Reprodução via streaming (sem necessidade de download completo); Download do vídeo pelo usuário

**Context:** O diagrama mostra o frontend lendo do storage; o Strict BFF herdado exclui a URL da API para vídeos. Streaming precisa de HTTP Range. A visibilidade (unlisted/rascunho) chega na Fase 04, então o mecanismo precisa permitir controle de acesso. Depende de TD-01.

**Options:**

### Option A: URL presignada de GET emitida pela API
- API (via BFF) valida acesso e devolve URL de curta duração; o `<video>` usa a URL direto no storage, que atende Range. Download usa a mesma ideia com `ResponseContentDisposition=attachment`.
- **Pros:** bytes fora da API; controle de acesso por emissão; Range nativo.
- **Cons:** URL expira (renovar em sessões longas); host público do storage obrigatório (mesma pegadinha do TD-02).

### Option B: Proxy pela API com suporte a Range
- API lê do storage e repassa o intervalo.
- **Pros:** acesso totalmente controlado; storage privado.
- **Cons:** todo vídeo passa por API (e BFF); contra o objetivo de performance e o Strict BFF.

### Option C: Bucket público de leitura
- URL fixa e permanente.
- **Pros:** o mais simples; cacheável por CDN.
- **Cons:** rascunhos/unlisted ficam acessíveis a quem souber a chave; sem controle de download.

**Recommendation:** Option A — única que combina Range nativo, bytes fora da API e controle de visibilidade; a expiração é mitigada com TTL de ~1h e renovação no frontend (Fase 05).

**Decision:** A (URL presignada de GET emitida pela API)
**Libraries:** @aws-sdk/client-s3, @aws-sdk/s3-request-presigner

**Revisions:**

- 2026-12-28 — Regra de acesso, igual para streaming, download e thumbnail: vídeo em `draft` só para o dono, e os demais (inclusive anônimos) recebem 404, sem revelar que ele existe; vídeo `published` para qualquer pessoa, sem login. Quem tem acesso a um vídeo que não está `ready` recebe 409. A ação de publicar continua na Fase 04; nesta fase os testes criam o estado `published` direto no banco. _Rationale:_ a regra definitiva entra agora e a Fase 04 não precisa mudar a rota.

---

## TD-08: Processing failure policy

**Scope:** Backend

**Capability:** Processamento automático do vídeo após upload (extração de duração e metadados); Geração automática de thumbnail a partir de um frame do vídeo

**Context:** O enunciado pede para decidir o que acontece quando o processamento falha. Há falhas transitórias (storage ou banco indisponível, worker reiniciado) e permanentes (arquivo que não é vídeo ou está corrompido). Depende de TD-03 (retry da fila) e TD-05 (`processing_status: failed`).

**Options:**

### Option A: Retry automático e estado final `failed`
- Até 3 tentativas com backoff exponencial (`attempts` + `backoff` do BullMQ); esgotadas, o vídeo vira `failed` com o motivo gravado. Falha permanente lança `UnrecoverableError` e não repete.
- **Pros:** absorve falhas transitórias; não gasta tentativas com arquivo inválido; estado e motivo visíveis no banco.
- **Cons:** o worker precisa classificar o erro; depois de `failed`, o dono precisa enviar o vídeo de novo.

### Option B: Option A + reprocessamento manual
- Endpoint para o dono pedir novo processamento de um vídeo `failed`.
- **Pros:** recupera sem novo upload.
- **Cons:** endpoint, autorização e testes a mais, sem exigência no plano nem no enunciado.

### Option C: Falhar na primeira tentativa
- Qualquer erro leva direto a `failed`.
- **Pros:** o mais simples.
- **Cons:** uma indisponibilidade momentânea do storage invalida um upload de até 10GB.

**Recommendation:** Option A — cobre as falhas transitórias com o que a fila já oferece, sem criar endpoint fora do escopo. O arquivo original é mantido no storage quando o vídeo termina em `failed`, o que permite adicionar a Option B depois.

**Decision:** A (até 3 tentativas com backoff exponencial, depois `failed` com motivo; falha permanente não repete)

**Revisions:**

- 2026-12-28 — Exceção à retenção do original em `failed`: o objeto que excede o limite de tamanho é apagado no `complete` (TD-02). _Rationale:_ manter o arquivo acima do limite anularia o próprio limite.

---

## TD-09: Metadata extraction and thumbnail generation

**Scope:** Backend

**Capability:** Processamento automático do vídeo após upload (extração de duração e metadados); Geração automática de thumbnail a partir de um frame do vídeo

**Context:** O TD-04 fixa onde o FFmpeg roda, mas não como o worker lê um arquivo de até 10GB. O `ffprobe` extrai duração e metadados e o `ffmpeg` gera a imagem de um frame. O wrapper `fluent-ffmpeg` está marcado como descontinuado no npm (verificado em 2026-12-28), então os binários são chamados com `child_process.spawn`, com argumentos em array e sem shell. Depende de TD-01 e TD-04.

**Options:**

### Option A: Leitura por URL presignada interna
- O worker assina um GET com o host interno do storage (nome do serviço no Compose) e passa a URL ao `ffprobe`/`ffmpeg`, que leem por HTTP Range.
- **Pros:** não baixa os 10GB nem exige disco; tempo pouco dependente do tamanho do arquivo.
- **Cons:** depende da rede durante a execução; exige um cliente S3 com endpoint interno, distinto do host público usado nas URLs do navegador (TD-02, TD-07).

### Option B: Download para disco temporário
- O worker baixa o objeto inteiro e processa o arquivo local.
- **Pros:** execução do FFmpeg independente da rede; sem URL presignada no processo.
- **Cons:** até 10GB de disco e de transferência por vídeo; limpeza obrigatória, inclusive em falha.

**Recommendation:** Option A — só duração, metadados e um frame são necessários, e baixar o arquivo inteiro para isso desperdiça disco e tempo. A URL presignada não pode ir para o log.

**Decision:** A (`ffprobe`/`ffmpeg` lendo por URL presignada interna, chamados via `child_process.spawn`)

**Revisions:**

- 2026-12-28 — Além da duração, o worker persiste largura, altura, codec de vídeo, codec de áudio (nulo quando não há áudio), bitrate e tamanho em bytes, um campo por coluna. A thumbnail sai do frame a 10% da duração. _Rationale:_ evita reprocessar os vídeos para obter dados básicos, e o instante proporcional funciona em vídeos curtos e tende a evitar aberturas pretas.

---

## TD-10: Bucket and object key layout

**Scope:** Backend

**Capability:** Serviço de armazenamento de arquivos (vídeos e thumbnails)

**Context:** O enunciado já fixa o storage (S3/MinIO) e deixa em aberto como organizá-lo. As chaves são gravadas na tabela de vídeos. O TD-07 entrega arquivos por URL presignada para manter rascunhos fora do acesso público. Depende de TD-01.

**Options:**

### Option A: Um bucket privado, prefixo por vídeo
- `videos/{id}/original` e `videos/{id}/thumbnail.jpg`, com `{id}` igual à PK UUID do vídeo.
- **Pros:** uma única política de acesso; tudo de um vídeo sob o mesmo prefixo; chave sem o nome de arquivo enviado pelo usuário.
- **Cons:** a thumbnail também precisa de URL presignada, o que reduz o cache no navegador.

### Option B: Dois buckets (vídeos privado, thumbnails público)
- Thumbnails com URL fixa de leitura pública.
- **Pros:** URL estável e cacheável para listagens.
- **Cons:** thumbnail de rascunho acessível a quem tiver o link; duas políticas a configurar e testar.

**Recommendation:** Option A — mantém a mesma regra de acesso do TD-07 para todos os arquivos e a configuração mais simples. O nome original do arquivo, se necessário no download, fica no banco e não na chave.

**Decision:** A (um bucket privado, `videos/{id}/original` e `videos/{id}/thumbnail.jpg`)

---

## Decisions Summary

| ID | Scope | Decision | Recommendation | Choice |
|----|-------|----------|---------------|--------|
| TD-01 | Backend | Object storage backend | A (MinIO, fixado pelo enunciado) | **A** |
| TD-02 | Cross-layer | Upload protocol and draft flow | A (S3 multipart presignado) | **A** |
| TD-03 | Backend | Queue backend | A (BullMQ + Redis) | **A** |
| TD-04 | Repo-wide | Worker topology / FFmpeg | A (2º entrypoint, container próprio) | **A** |
| TD-05 | Cross-layer | Video state model | B (dois eixos) | **B** |
| TD-06 | Cross-layer | Public video ID | A (ID aleatório curto, base64url) | **A** |
| TD-07 | Cross-layer | Delivery: streaming + download | A (GET presignado) | **A** |
| TD-08 | Backend | Processing failure policy | A (retry + `failed`) | **A** |
| TD-09 | Backend | Metadata and thumbnail extraction | A (URL presignada interna) | **A** |
| TD-10 | Backend | Bucket and key layout | A (um bucket privado) | **A** |
