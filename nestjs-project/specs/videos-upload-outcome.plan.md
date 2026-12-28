---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.12
target_file: test/videos-upload-outcome.e2e-spec.ts
---

# Conclusão e cancelamento do upload — Test Plan

## Application Overview

São os dois desfechos de um upload em andamento. `POST /videos/:publicId/upload/complete` monta o objeto no storage, passa o vídeo para `processing` e enfileira o processamento; repetir a chamada é seguro. `DELETE /videos/:publicId/upload` aborta o multipart e remove o rascunho.

## Test Scenarios

### 1. POST /videos/:publicId/upload/complete

**Setup:** `Test.createTestingModule({ imports: [AppModule] })` com os mesmos pipes e filtros globais do `main.ts`; `beforeEach` limpa as tabelas com `cleanAllTables` e zera o `ThrottlerStorage`. Postgres, MinIO e Redis reais, com o bucket e o prefixo de fila de teste do `src/test/setup-env.ts`. Usuários criados por registro, confirmação e login, como em `test/auth.e2e-spec.ts`. `beforeEach` também esvazia a fila `video-processing` de teste. O upload é iniciado por `POST /videos` com `size: 1024` (uma parte); quando o cenário pede a parte enviada, ela é assinada pela API e enviada com `PUT`. Nenhum worker consome a fila de teste, então o vídeo concluído permanece em `processing`.

#### 1.1. conclui-e-aceita-repeticao

**Covers AC:** #1
**Source:** auto
**Last sync:** 2026-12-28T17:50:40Z

**Steps:**
  1. Enviar a parte 1 e chamar POST /videos/:publicId/upload/complete com `{ parts: [{ part_number: 1, etag }] }`
    - expect: status `202` com o `public_id` do vídeo e `processing_status: "processing"`
    - expect: o registro em `videos` está em `processing`
  2. Repetir a mesma chamada
    - expect: status `202` com o mesmo body
    - expect: a fila `video-processing` de teste tem um único job, com o `id` do vídeo

#### 1.2. recusa-etag-divergente

**Covers AC:** #2
**Source:** auto
**Last sync:** 2026-12-28T17:50:40Z

**Steps:**
  1. Enviar a parte 1 e concluir com `etag: "\"00000000000000000000000000000000\""`
    - expect: status `422` com `error: "INVALID_UPLOAD_PARTS"`
    - expect: o registro em `videos` continua em `uploading`

#### 1.3. aceita-corpo-com-10000-partes

**Covers AC:** #2
**Source:** auto
**Last sync:** 2026-12-28T17:50:40Z

**Steps:**
  1. Sem enviar partes, concluir com 10000 itens de `part_number` 1 a 10000 e `etag` de 32 caracteres hexadecimais entre aspas
    - expect: status `422` com `error: "INVALID_UPLOAD_PARTS"` — o corpo passou pelo parser JSON e pela validação, e quem recusou foi o storage; `413` ou `400` é falha

#### 1.4. exige-a-lista-de-partes

**Covers AC:** #3
**Source:** auto
**Last sync:** 2026-12-28T17:50:40Z

**Steps:**
  1. POST /videos/:publicId/upload/complete com `{}`
    - expect: status `400` com `error: "VALIDATION_ERROR"`
    - expect: o registro em `videos` continua em `uploading`

### 2. DELETE /videos/:publicId/upload

**Setup:** `Test.createTestingModule({ imports: [AppModule] })` com os mesmos pipes e filtros globais do `main.ts`; `beforeEach` limpa as tabelas com `cleanAllTables` e zera o `ThrottlerStorage`. Postgres, MinIO e Redis reais, com o bucket e o prefixo de fila de teste do `src/test/setup-env.ts`. Usuários criados por registro, confirmação e login, como em `test/auth.e2e-spec.ts`. `beforeEach` também esvazia a fila `video-processing` de teste. O upload é iniciado por `POST /videos` com `size: 1024` (uma parte); quando o cenário pede a parte enviada, ela é assinada pela API e enviada com `PUT`. Nenhum worker consome a fila de teste, então o vídeo concluído permanece em `processing`.

#### 2.1. cancela-e-remove-o-rascunho

**Covers AC:** #4
**Source:** auto
**Last sync:** 2026-12-28T17:50:40Z

**Steps:**
  1. DELETE /videos/:publicId/upload pelo dono
    - expect: status `204` sem body
    - expect: o registro não existe mais em `videos`
  2. GET /videos/:publicId/upload/parts pelo dono
    - expect: status `404` com `error: "VIDEO_NOT_FOUND"`

#### 2.2. recusa-cancelar-video-em-processamento

**Covers AC:** #5
**Source:** auto
**Last sync:** 2026-12-28T17:50:40Z

**Steps:**
  1. Enviar a parte 1, concluir o upload e chamar DELETE /videos/:publicId/upload pelo dono
    - expect: status `409` com `error: "VIDEO_NOT_UPLOADING"`
    - expect: o registro continua em `videos`, em `processing`

### 3. Acesso nas duas rotas

**Setup:** `Test.createTestingModule({ imports: [AppModule] })` com os mesmos pipes e filtros globais do `main.ts`; `beforeEach` limpa as tabelas com `cleanAllTables` e zera o `ThrottlerStorage`. Postgres, MinIO e Redis reais, com o bucket e o prefixo de fila de teste do `src/test/setup-env.ts`. Usuários criados por registro, confirmação e login, como em `test/auth.e2e-spec.ts`. `beforeEach` também esvazia a fila `video-processing` de teste. O upload é iniciado por `POST /videos` com `size: 1024` (uma parte); quando o cenário pede a parte enviada, ela é assinada pela API e enviada com `PUT`. Nenhum worker consome a fila de teste, então o vídeo concluído permanece em `processing`.

#### 3.1. restringe-os-desfechos-ao-dono

**Covers AC:** #6
**Source:** auto
**Last sync:** 2026-12-28T17:50:40Z

**Steps:**
  1. Chamar as duas rotas sem header `Authorization`, com body válido no POST
    - expect: status `401` em ambas
  2. Chamar as duas rotas com o token de outro usuário, com body válido no POST
    - expect: status `404` com `error: "VIDEO_NOT_FOUND"` em ambas
    - expect: o registro continua em `videos`, em `uploading`
