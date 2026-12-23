#!/usr/bin/env bash
# Roda testes. Uso: scripts/test.sh [backend|frontend|e2e|all]   (padrão: all = backend + frontend + e2e)
# Requer os ambientes no ar (scripts/up.sh).
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

backend() {
  log "Backend: unitários + integração"
  (cd "$BACK" && docker compose exec -T nestjs-api npm test)
  log "Backend: e2e"
  (cd "$BACK" && docker compose exec -T nestjs-api npm run test:e2e)
}

frontend() {
  log "Frontend: Vitest"
  (cd "$FRONT" && docker compose exec -T next-frontend npm test)
}

# O Playwright roda no host e exige o dev server com MSW_ENABLED=true; no fim volta ao dev server normal.
e2e() {
  log "Frontend: Playwright (dev server com MSW)"
  (cd "$FRONT" && docker compose restart next-frontend)
  start_front_dev "MSW_ENABLED=true"
  local rc=0
  (cd "$FRONT" && npx playwright test) || rc=$?
  (cd "$FRONT" && docker compose restart next-frontend)
  start_front_dev
  return "$rc"
}

case "${1:-all}" in
  backend)  backend ;;
  frontend) frontend ;;
  e2e)      e2e ;;
  all)      backend; frontend; e2e ;;
  *) echo "Uso: $0 [backend|frontend|e2e|all]" >&2; exit 2 ;;
esac
