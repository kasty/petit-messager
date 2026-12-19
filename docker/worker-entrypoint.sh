#!/bin/sh
# Lance le Worker en local (docker-compose.yml) : base D1 locale dans /data, secrets de test.
set -e

env_file=/tmp/worker.env
cp /app/docker/worker.env "$env_file"
# Téléphone WhatsApp facultatif : il reçoit les messages adressés à Papa comme à Mamie.
if [ -n "$WHATSAPP_PHONE" ] && [ -n "$WHATSAPP_APIKEY" ]; then
  target=$(printf '{"phone":"%s","apikey":"%s"}' "$WHATSAPP_PHONE" "$WHATSAPP_APIKEY")
  printf "WHATSAPP='{\"papa\":%s,\"mamie\":%s}'\n" "$target" "$target" >> "$env_file"
fi

wrangler d1 migrations apply DB --local --persist-to /data
exec wrangler dev --ip 0.0.0.0 --port 8787 --persist-to /data --env-file "$env_file" --show-interactive-dev-session=false
