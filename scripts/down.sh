#!/usr/bin/env bash
# Derruba as stacks do frontend e do backend (containers e rede). Dados do banco são mantidos.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

log "Frontend"; (cd "$FRONT" && docker compose down)
log "Backend";  (cd "$BACK" && docker compose down)
