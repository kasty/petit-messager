#!/bin/sh
# Démarre l'environnement local, attend que le site réponde, puis ouvre l'envoi et l'iPad.
set -e
cd "$(dirname "$0")/.."

port="${MESSAGER_PORT:-8765}"
base="http://localhost:$port"

MESSAGER_PORT="$port" docker compose up -d --build --wait

printf 'Attente du site…'
tries=0
until curl -fs -o /dev/null "$base/ipad/"; do
  tries=$((tries + 1))
  if [ "$tries" -ge 30 ]; then
    echo ' : le site ne répond pas. Voir « docker compose logs worker ».'
    exit 1
  fi
  printf '.'
  sleep 1
done
echo ' prêt.'

if command -v open >/dev/null 2>&1; then opener=open
elif command -v xdg-open >/dev/null 2>&1; then opener=xdg-open
else opener=''
fi

for url in "$base/envoyer/?de=papa" "$base/ipad/"; do
  if [ -n "$opener" ]; then "$opener" "$url"; else echo "Ouvrez $url"; fi
done

echo "Code famille : test — arrêter avec « docker compose down »."
