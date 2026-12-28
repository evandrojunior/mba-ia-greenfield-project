---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.11
target_file: test/videos-upload-parts.e2e-spec.ts
---

# Partes do upload — Test Plan

## Application Overview

As duas rotas atendem o dono enquanto o vídeo está em `uploading`: `POST /videos/:publicId/upload/part-urls` assina as URLs com que o cliente envia as partes direto ao storage, e `GET /videos/:publicId/upload/parts` lista o que o storage já recebeu, para retomar um upload interrompido.

## Test Scenarios

### 1. POST /videos/:publicId/upload/part-urls

**Setup:** `Test.createTestingModule({ imports: [AppModule] })` com os mesmos pipes e filtros globais do `main.ts`; `beforeEach` limpa as tabelas com `cleanAllTables` e zera o `ThrottlerStorage`. Postgres, MinIO e Redis reais, com o bucket e o prefixo de fila de teste do `src/test/setup-env.ts`. Usuários criados por registro, confirmação e login, como em `test/auth.e2e-spec.ts`. O upload é iniciado por `POST /videos` com `size: 134217728` (duas partes).

#### 1.1. assina-as-partes-pedidas

**Covers AC:** #1
**Source:** auto
**Last sync:** 2026-12-28T17:50:40Z

**Steps:**
  1. POST /videos/:publicId/upload/part-urls pelo dono com `{ part_numbers: [1, 2] }`
    - expect: status `200` com `expires_in: 900`
    - expect: `parts` tem dois itens, com `part_number` 1 e 2 e URLs diferentes entre si
    - expect: o host de cada `url` é o de `STORAGE_PUBLIC_ENDPOINT`

#### 1.2. rejeita-lista-de-partes-invalida

**Covers AC:** #2
**Source:** auto
**Last sync:** 2026-12-28T17:50:40Z

**Steps:**
  1. POST /videos/:publicId/upload/part-urls com `{ part_numbers: [] }`
    - expect: status `400` com `error: "VALIDATION_ERROR"`
  2. Repetir com `{ part_numbers: [1, 1] }`
    - expect: status `400` com `error: "VALIDATION_ERROR"`
  3. Repetir com `part_numbers` de 1 a 101
    - expect: status `400` com `error: "VALIDATION_ERROR"`

### 2. GET /videos/:publicId/upload/parts

**Setup:** `Test.createTestingModule({ imports: [AppModule] })` com os mesmos pipes e filtros globais do `main.ts`; `beforeEach` limpa as tabelas com `cleanAllTables` e zera o `ThrottlerStorage`. Postgres, MinIO e Redis reais, com o bucket e o prefixo de fila de teste do `src/test/setup-env.ts`. Usuários criados por registro, confirmação e login, como em `test/auth.e2e-spec.ts`. O upload é iniciado por `POST /videos` com `size: 134217728` (duas partes).

#### 2.1. lista-so-as-partes-enviadas

**Covers AC:** #3
**Source:** auto
**Last sync:** 2026-12-28T17:50:40Z

**Steps:**
  1. GET /videos/:publicId/upload/parts pelo dono antes de enviar qualquer parte
    - expect: status `200` com `parts: []` e `part_size: 67108864`
  2. Assinar a parte 2 e enviar um corpo de 1024 bytes com `PUT` na `url` recebida
    - expect: o storage responde `200` com o header `ETag`
  3. GET /videos/:publicId/upload/parts de novo
    - expect: status `200` com um único item: `part_number: 2`, `size: 1024` e `etag` igual ao header `ETag` recebido

### 3. Acesso e estado nas duas rotas

**Setup:** `Test.createTestingModule({ imports: [AppModule] })` com os mesmos pipes e filtros globais do `main.ts`; `beforeEach` limpa as tabelas com `cleanAllTables` e zera o `ThrottlerStorage`. Postgres, MinIO e Redis reais, com o bucket e o prefixo de fila de teste do `src/test/setup-env.ts`. Usuários criados por registro, confirmação e login, como em `test/auth.e2e-spec.ts`. O upload é iniciado por `POST /videos` com `size: 134217728` (duas partes).

#### 3.1. restringe-as-rotas-ao-dono

**Covers AC:** #4
**Source:** auto
**Last sync:** 2026-12-28T17:50:40Z

**Steps:**
  1. Chamar as duas rotas, com body válido no POST, usando o token de outro usuário
    - expect: status `404` com `error: "VIDEO_NOT_FOUND"` em ambas
  2. Chamar as duas rotas sem header `Authorization`
    - expect: status `401` em ambas

#### 3.2. recusa-video-fora-de-uploading

**Covers AC:** #5
**Source:** auto
**Last sync:** 2026-12-28T17:50:40Z

**Steps:**
  1. Alterar `processing_status` do vídeo para `processing` direto no repositório e chamar as duas rotas pelo dono
    - expect: status `409` com `error: "VIDEO_NOT_UPLOADING"` em ambas
