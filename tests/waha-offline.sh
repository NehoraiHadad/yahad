#!/usr/bin/env bash
# Exercise the actual REST contract without exposing a port or reaching WhatsApp.
set -euo pipefail
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
container=''
cleanup() {
  if [[ -n "$container" ]]; then docker rm --force --volumes "$container" >/dev/null; fi
  rm -rf "$tmp"
}
trap cleanup EXIT
image=$(WAHA_API_KEY=unused docker compose -f deploy/waha.compose.yaml config --images)
node_modules/.bin/esbuild tests/waha-offline.ts --bundle --platform=node --format=esm --target=node24 \
  --external:sharp --external:jimp --external:audio-decode --external:link-preview-js \
  '--banner:js=import{createRequire as makeRequire}from"node:module";const require=makeRequire(import.meta.url);' \
  --outfile="$tmp/contract.mjs"
container=$(docker run -d --network none -v /app/.sessions \
  -e WAHA_API_KEY=synthetic-test-key-no-network-00000000 -e WAHA_PRINT_QR=false \
  -e WAHA_EVENTS_DOWNLOAD_MEDIA=false -e WAHA_API_DOWNLOAD_MEDIA=false \
  -e WAHA_DASHBOARD_ENABLED=false -e WHATSAPP_SWAGGER_ENABLED=false "$image")
docker cp "$tmp/contract.mjs" "$container:/tmp/contract.mjs"
docker exec "$container" node /tmp/contract.mjs
docker restart --time 5 "$container" >/dev/null
docker exec "$container" node /tmp/contract.mjs
