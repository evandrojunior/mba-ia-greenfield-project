#!/usr/bin/env bash
# Para as stacks do frontend e do backend. Usa `stop` (não `down`): o db do compose não tem volume nomeado,
# então remover o container descartaria os dados do banco. `up.sh` retoma os containers parados.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

log "Frontend"; (cd "$FRONT" && docker compose stop)
log "Backend";  (cd "$BACK" && docker compose stop)
