#!/usr/bin/env bash
# Funções compartilhadas por up.sh, down.sh e test.sh. Não executar direto.
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BACK="$ROOT/nestjs-project"
FRONT="$ROOT/next-frontend"

log() { printf '\n==> %s\n' "$*"; }

# Espera uma URL responder (qualquer status HTTP). Uso: wait_http <url> [timeout_s]
wait_http() {
  local url=$1 timeout=${2:-120} i=0
  until curl -s -o /dev/null "$url"; do
    i=$((i + 2))
    [ "$i" -ge "$timeout" ] && { echo "Timeout esperando $url" >&2; return 1; }
    sleep 2
  done
}

# Sobe o dev server do front (3001) em background, se ainda não responde. Uso: start_front_dev [VAR=valor]
# O compose do front define MSW_ENABLED=true; por isso o padrão aqui força false (front real, falando com a API).
start_front_dev() {
  if curl -s -o /dev/null http://localhost:3001; then
    echo "Frontend já responde em :3001, mantendo."
    return
  fi
  (cd "$FRONT" && docker compose exec -T -d next-frontend sh -c "${1:-MSW_ENABLED=false} npm run dev")
  wait_http http://localhost:3001
}
