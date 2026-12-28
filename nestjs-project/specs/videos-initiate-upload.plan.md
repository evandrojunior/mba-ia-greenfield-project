---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.10
target_file: test/videos-initiate-upload.e2e-spec.ts
---

# POST /videos — Test Plan

## Application Overview

`POST /videos` inicia um upload: cria o rascunho no canal do usuário autenticado, abre o multipart no storage e devolve o ID público e o tamanho das partes. Os bytes do vídeo não passam pela API, então os testes não enviam arquivo: só verificam o contrato HTTP e o rascunho gravado.

## Test Scenarios

### 1. POST /videos

**Setup:** `Test.createTestingModule({ imports: [AppModule] })` com os mesmos pipes e filtros globais do `main.ts`; `beforeEach` limpa as tabelas com `cleanAllTables` e zera o `ThrottlerStorage`. Postgres, MinIO e Redis reais, com o bucket e o prefixo de fila de teste do `src/test/setup-env.ts`. Usuários criados por registro, confirmação e login, como em `test/auth.e2e-spec.ts`.

#### 1.1. inicia-upload-e-cria-rascunho

**Covers AC:** #1, #5
**Source:** auto
**Last sync:** 2026-12-28T17:50:40Z

**Steps:**
  1. POST /videos com o token do usuário e body `{ filename: "aula.mp4", content_type: "video/mp4", size: 1048576 }`
    - expect: status `201`
    - expect: `public_id` casa com `^[A-Za-z0-9_-]{11}$`
    - expect: `title` é `"aula"`, `processing_status` é `"uploading"` e `publication_status` é `"draft"`
    - expect: `part_size` é `67108864` e `part_count` é `1`
    - expect: as chaves do body são exatamente `public_id`, `title`, `processing_status`, `publication_status`, `part_size` e `part_count` — sem `upload_id` nem chave do objeto
  2. Consultar `videos` pelo `public_id` devolvido
    - expect: existe um registro, ligado ao canal do usuário, em `uploading` e `draft`

#### 1.2. rejeita-formato-fora-da-lista

**Covers AC:** #2
**Source:** auto
**Last sync:** 2026-12-28T17:50:40Z

**Steps:**
  1. POST /videos com o body válido, trocando `content_type` por `"video/x-matroska"`
    - expect: status `400` com `error: "VALIDATION_ERROR"`
    - expect: nenhum registro em `videos`

#### 1.3. aplica-limite-de-10-gib

**Covers AC:** #3
**Source:** auto
**Last sync:** 2026-12-28T17:50:40Z

**Steps:**
  1. POST /videos com `size: 10737418241`
    - expect: status `400` com `error: "VALIDATION_ERROR"`
  2. POST /videos com `size: 10737418240`
    - expect: status `201` com `part_count: 160`

#### 1.4. exige-autenticacao

**Covers AC:** #4
**Source:** auto
**Last sync:** 2026-12-28T17:50:40Z

**Steps:**
  1. POST /videos com body válido e sem header `Authorization`
    - expect: status `401`
    - expect: nenhum registro em `videos`

#### 1.5. nao-aplica-limite-de-requisicoes

**Covers AC:** #6
**Source:** auto
**Last sync:** 2026-12-28T17:50:40Z

**Steps:**
  1. POST /videos com body válido 11 vezes seguidas, com o mesmo token e sem zerar o `ThrottlerStorage` entre as chamadas
    - expect: as 11 respostas têm status `201`; nenhuma é `429`
