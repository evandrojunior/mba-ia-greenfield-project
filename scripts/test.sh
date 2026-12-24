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
  # Registrado antes de trocar o modo: falha, timeout ou Ctrl+C também restauram o front normal.
  # O status de saída original é preservado.
  trap restore_front EXIT
  trap 'exit 130' INT TERM
  (cd "$FRONT" && docker compose restart next-frontend)
  start_front_dev "MSW_ENABLED=true"
  (cd "$FRONT" && npx playwright test)
}

restore_front() {
  trap - EXIT INT TERM
  echo "Restaurando o dev server normal do frontend..."
  (cd "$FRONT" && docker compose restart next-frontend && start_front_dev) ||
    echo "AVISO: não consegui restaurar o frontend; rode scripts/up.sh." >&2
}

case "${1:-all}" in
  backend)  backend ;;
  frontend) frontend ;;
  e2e)      e2e ;;
  all)      backend; frontend; e2e ;;
  *) echo "Uso: $0 [backend|frontend|e2e|all]" >&2; exit 2 ;;
esac
