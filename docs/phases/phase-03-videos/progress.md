# phase-03-videos — Progress

**Status:** in_progress
**SIs:** 1/19 completed

### SI-03.1 — Infra: Subir MinIO, Redis e FFmpeg no Compose
- **Status:** completed
- **Tests:** no tests
- **Observations:**
  - `redis:8.12.2-alpine` escolhida como tag fixa; o plano pedia só "tag de versão fixa".
  - `minio` guarda os objetos em volume anônimo, como o `db`: `docker compose down` seguido de `up` começa vazio; `scripts/down.sh` usa `stop` e preserva.

### SI-03.2 — Infra: Instalar Dependências, Configurar Namespaces e Extrair CoreModule
- **Status:** pending
- **Tests:** —
- **Observations:** none

### SI-03.3 — Criar StorageModule
- **Status:** pending
- **Tests:** —
- **Observations:** none

### SI-03.4 — Criar Entidade Video e Migration
- **Status:** pending
- **Tests:** —
- **Observations:** none

### SI-03.5 — Implementar VideosService com ID Público e Regra de Acesso
- **Status:** pending
- **Tests:** —
- **Observations:** none

### SI-03.6 — Suportar Autenticação Opcional no JwtAuthGuard
- **Status:** pending
- **Tests:** —
- **Observations:** none

### SI-03.7 — Implementar Iniciação e Partes do Upload
- **Status:** pending
- **Tests:** —
- **Observations:** none

### SI-03.8 — Implementar Conclusão do Upload e Enfileiramento
- **Status:** pending
- **Tests:** —
- **Observations:** none

### SI-03.9 — Implementar Cancelamento e Expiração de Uploads
- **Status:** pending
- **Tests:** —
- **Observations:** none

### SI-03.10 — Expor Endpoint de Iniciação do Upload
- **Status:** pending
- **Tests:** —
- **Observations:** none

### SI-03.11 — Expor Endpoints de Partes do Upload
- **Status:** pending
- **Tests:** —
- **Observations:** none

### SI-03.12 — Expor Endpoints de Conclusão e Cancelamento
- **Status:** pending
- **Tests:** —
- **Observations:** none

### SI-03.13 — Implementar VideoDeliveryService
- **Status:** pending
- **Tests:** —
- **Observations:** none

### SI-03.14 — Expor Endpoints de Consulta e Entrega
- **Status:** pending
- **Tests:** —
- **Observations:** none

### SI-03.15 — Implementar MediaService com FFmpeg
- **Status:** pending
- **Tests:** —
- **Observations:** none

### SI-03.16 — Implementar Processamento do Vídeo
- **Status:** pending
- **Tests:** —
- **Observations:** none

### SI-03.17 — Agendar Limpeza de Uploads Abandonados
- **Status:** pending
- **Tests:** —
- **Observations:** none

### SI-03.18 — Subir o Worker em Container Próprio
- **Status:** pending
- **Tests:** —
- **Observations:** none

### SI-03.19 — Atualizar Contrato OpenAPI e Documentação
- **Status:** pending
- **Tests:** —
- **Observations:** none
