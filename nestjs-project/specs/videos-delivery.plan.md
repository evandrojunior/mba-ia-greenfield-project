---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.14
target_file: test/videos-delivery.e2e-spec.ts
---

# Consulta e entrega do vídeo — Test Plan

## Application Overview

A URL única do vídeo expõe estado e metadados, e três rotas emitem URLs temporárias de streaming, download e thumbnail. O token é opcional: vídeos `published` são abertos a anônimos e `draft` só existe para o dono. O acesso é decidido antes do estado. O comportamento das URLs no storage (`Range`, `Content-Disposition`) é coberto pelos testes de integração do SI-03.13.

## Test Scenarios

### 1. GET /videos/:publicId

**Setup:** `Test.createTestingModule({ imports: [AppModule] })` com os mesmos pipes e filtros globais do `main.ts`; `beforeEach` limpa as tabelas com `cleanAllTables` e zera o `ThrottlerStorage`. Postgres, MinIO e Redis reais, com o bucket e o prefixo de fila de teste do `src/test/setup-env.ts`. Usuários criados por registro, confirmação e login, como em `test/auth.e2e-spec.ts`. Os vídeos são inseridos pelo repositório, no canal do dono, já no estado que o cenário pede: a publicação é da Fase 04 e o worker não roda nesta suíte. Vídeos `ready` levam `thumbnail_key` e os metadados preenchidos. "As quatro rotas" são `GET /videos/:publicId` e as suas `/stream-url`, `/download-url` e `/thumbnail-url`.

#### 1.1. dono-consulta-em-qualquer-estado

**Covers AC:** #1
**Source:** auto
**Last sync:** 2026-12-28T17:50:40Z

**Steps:**
  1. Inserir quatro vídeos `draft`, um em cada `processing_status` (`uploading`, `processing`, `ready`, `failed`), e consultar cada um com o token do dono
    - expect: status `200` nas quatro consultas, com o `processing_status` correspondente
    - expect: as chaves do body são exatamente as do contrato `GET /videos/:publicId` — sem `id`, `upload_id`, `original_key` ou `thumbnail_key`
    - expect: no vídeo `ready`, `duration_seconds`, `bitrate` e `size_bytes` são do tipo `number`
    - expect: no vídeo `failed`, `failure_reason` traz o valor gravado

### 2. GET /videos/:publicId/stream-url

**Setup:** `Test.createTestingModule({ imports: [AppModule] })` com os mesmos pipes e filtros globais do `main.ts`; `beforeEach` limpa as tabelas com `cleanAllTables` e zera o `ThrottlerStorage`. Postgres, MinIO e Redis reais, com o bucket e o prefixo de fila de teste do `src/test/setup-env.ts`. Usuários criados por registro, confirmação e login, como em `test/auth.e2e-spec.ts`. Os vídeos são inseridos pelo repositório, no canal do dono, já no estado que o cenário pede: a publicação é da Fase 04 e o worker não roda nesta suíte. Vídeos `ready` levam `thumbnail_key` e os metadados preenchidos. "As quatro rotas" são `GET /videos/:publicId` e as suas `/stream-url`, `/download-url` e `/thumbnail-url`.

#### 2.1. recusa-video-ainda-em-processamento

**Covers AC:** #4
**Source:** auto
**Last sync:** 2026-12-28T17:50:40Z

**Steps:**
  1. GET /videos/:publicId/stream-url pelo dono de um vídeo em `processing`
    - expect: status `409` com `error: "VIDEO_NOT_READY"`

#### 2.2. emite-url-de-streaming

**Covers AC:** #5
**Source:** auto
**Last sync:** 2026-12-28T17:50:40Z

**Steps:**
  1. GET /videos/:publicId/stream-url pelo dono de um vídeo `ready`
    - expect: status `200` com `expires_in: 3600`
    - expect: `url` é uma URL absoluta com o host de `STORAGE_PUBLIC_ENDPOINT`

### 3. Acesso nas quatro rotas

**Setup:** `Test.createTestingModule({ imports: [AppModule] })` com os mesmos pipes e filtros globais do `main.ts`; `beforeEach` limpa as tabelas com `cleanAllTables` e zera o `ThrottlerStorage`. Postgres, MinIO e Redis reais, com o bucket e o prefixo de fila de teste do `src/test/setup-env.ts`. Usuários criados por registro, confirmação e login, como em `test/auth.e2e-spec.ts`. Os vídeos são inseridos pelo repositório, no canal do dono, já no estado que o cenário pede: a publicação é da Fase 04 e o worker não roda nesta suíte. Vídeos `ready` levam `thumbnail_key` e os metadados preenchidos. "As quatro rotas" são `GET /videos/:publicId` e as suas `/stream-url`, `/download-url` e `/thumbnail-url`.

#### 3.1. esconde-rascunho-de-quem-nao-e-dono

**Covers AC:** #2
**Source:** auto
**Last sync:** 2026-12-28T17:50:40Z

**Steps:**
  1. Chamar as quatro rotas de um vídeo `draft` e `ready` sem token
    - expect: status `404` com `error: "VIDEO_NOT_FOUND"` em todas
  2. Repetir com o token de outro usuário
    - expect: status `404` com `error: "VIDEO_NOT_FOUND"` em todas
  3. GET /videos/:publicId com um `public_id` inexistente, sem token
    - expect: status `404` com body idêntico ao do rascunho

#### 3.2. abre-video-publicado-a-anonimos

**Covers AC:** #3
**Source:** auto
**Last sync:** 2026-12-28T17:50:40Z

**Steps:**
  1. Chamar as quatro rotas de um vídeo `published` e `ready` sem token
    - expect: status `200` em todas
    - expect: as três rotas de URL devolvem `url` e `expires_in: 3600`

#### 3.3. recusa-token-expirado

**Covers AC:** #6
**Source:** auto
**Last sync:** 2026-12-28T17:50:40Z

**Steps:**
  1. Assinar um access token do dono já expirado, com o segredo da aplicação, e chamar as quatro rotas de um vídeo `published` e `ready`
    - expect: status `401` em todas, embora a chamada sem token fosse atendida
