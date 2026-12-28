#!/usr/bin/env bash
# Sobe backend e frontend (passos do README). Idempotente.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

log "Backend: containers (API, PostgreSQL, Mailpit, MinIO, Redis, worker de vídeo)"
cd "$BACK"
docker compose up -d --build
docker compose exec -T nestjs-api npm install
docker compose exec -T nestjs-api npm run migration:run
# O worker sobe antes das dependências e das migrations, e não recarrega o código sozinho.
docker compose restart video-worker
wait_video_worker

if curl -s -o /dev/null http://localhost:3000; then
  echo "API já responde em :3000, mantendo."
else
  docker compose exec -T -d nestjs-api npm run start:dev
  wait_http http://localhost:3000
fi

log "Frontend"
cd "$FRONT"
[ -f .env.local ] || { echo "Falta next-frontend/.env.local (copie de .env.example e ajuste)." >&2; exit 1; }
docker compose up -d
docker compose exec -T next-frontend npm install
start_front_dev

log "Pronto"
echo "Frontend: http://localhost:3001"
echo "API:      http://localhost:3000  (Swagger em /api/docs com SWAGGER_ENABLED=true)"
echo "Mailpit:  http://localhost:8025"
