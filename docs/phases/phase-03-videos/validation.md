---
kind: phase
name: phase-03-videos
status: clean
issue_count: 0
sources_mtime:
  docs/phases/phase-03-videos/context.md: "2026-12-28T10:55:02-03:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-28T10:53:33-03:00"
issues:
  - id: AMB-1
    status: resolved
    summary: "Quem pode reproduzir e baixar um vídeo nesta fase não está definido"
    resolved_by: phase-03-videos/TD-07
  - id: AMB-2
    status: resolved
    summary: "Estado antes do complete e destino de uploads abandonados não definidos"
    resolved_by: phase-03-videos/TD-05
  - id: AMB-3
    status: resolved
    summary: "Formatos aceitos e forma de impor o limite de 10GB não definidos"
    resolved_by: phase-03-videos/TD-02
  - id: AMB-4
    status: resolved
    summary: "Quais metadados extrair e de qual instante sai a thumbnail"
    resolved_by: phase-03-videos/TD-09
advisories: []
---

# phase-03-videos — Validation

## Findings

### Inconsistencies

_None._

### Ambiguities

_None._

### Missing Decisions

_None._

### Dependency Gaps

_None._

### Inherited Constraint Conflicts

_None._

### Unresolved Open Questions

_None._

### UI Coverage Gaps

_None._

## Resolved Issues

- **AMB-1** _(resolved_by phase-03-videos/TD-07)_ — Quem pode reproduzir e baixar um vídeo nesta fase não está definido. Decisão: rascunho só para o dono (404 aos demais), `published` para qualquer pessoa, 409 se não estiver `ready`.
- **AMB-2** _(resolved_by phase-03-videos/TD-05)_ — Estado antes do complete e destino de uploads abandonados não definidos. Decisão: nasce `uploading`; o dono pode cancelar e um job remove uploads com mais de 24h.
- **AMB-3** _(resolved_by phase-03-videos/TD-02)_ — Formatos aceitos e forma de impor o limite de 10GB não definidos. Decisão: MP4, WebM e MOV até 10 × 2³⁰ bytes, com conferência no `complete` e no worker; exceção de retenção registrada também no TD-08.
- **AMB-4** _(resolved_by phase-03-videos/TD-09)_ — Quais metadados extrair e de qual instante sai a thumbnail. Decisão: largura, altura, codecs, bitrate e tamanho; thumbnail a 10% da duração.
