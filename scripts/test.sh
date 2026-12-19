#!/bin/sh
# Lance les tests de l'API sur une base neuve, dans un projet Docker distinct de celui de scripts/dev.sh.
# --profile test : arrêter aussi worker-blank, sinon sa base (volume d1-blank) survit au lancement suivant.
set -e
cd "$(dirname "$0")/.."

export COMPOSE_PROJECT_NAME=petit-messager-tests
export MESSAGER_PORT="${MESSAGER_TEST_PORT:-8766}"
# Les tests envoient des messages de l'enfant : aucun WhatsApp ne doit partir.
export WHATSAPP_PHONE='' WHATSAPP_APIKEY=''

trap 'docker compose --profile test down -v --remove-orphans >/dev/null 2>&1' EXIT
docker compose --profile test down -v --remove-orphans >/dev/null 2>&1 || true
docker compose up -d --build --wait
docker compose --profile test run --rm tests
