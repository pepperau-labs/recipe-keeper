#!/usr/bin/env bash
# Test the committed store package without exposing a host port or using real app data.
set -euo pipefail
cd "$(dirname "$0")/../.."
work=$(mktemp -d)
name="rk-check-${work##*.}"
name=${name,,}
supervisor=ghcr.io/home-assistant/amd64-hassio-supervisor:2026.12.4
cleanup() {
  docker rm -f "$name" >/dev/null 2>&1 || true
  docker network rm "$name" >/dev/null 2>&1 || true
  docker image rm "$name" >/dev/null 2>&1 || true
  rm -rf "$work"
}
trap cleanup EXIT
mkdir "$work"/{repo,config,data}
echo "Checking $(git rev-parse --short HEAD)"
git archive HEAD | tar -x -C "$work/repo"
docker run --rm --network none -v "$work/repo:/repo:ro" --entrypoint python3 \
  "$supervisor" /repo/recipe_keeper/qa/store.py --options >"$work/data/options.json"
docker build -t "$name" "$work/repo/recipe_keeper"
docker network create --internal --subnet 172.30.32.0/28 "$name" >/dev/null

check_install() {
  docker run -d --name "$name" --network "$name" --ip 172.30.32.3 \
    -v "$work/config:/config" -v "$work/data:/data" -e SUPERVISOR_TOKEN=test-only "$name" >/dev/null
  docker run --rm -i --network "$name" --ip 172.30.32.2 "$name" node --input-type=module - "$1" \
    <"$work/repo/recipe_keeper/qa/ingress.js" || { docker logs "$name"; return 1; }
  docker exec "$name" node -e \
    "fetch('http://127.0.0.1:8099/api/library').then(r => require('node:assert').equal(r.status,403))"
  docker stop "$name" >/dev/null
  docker rm "$name" >/dev/null
}

check_install fresh
test -f "$work/data/mealplan.json"
test -f "$work/config/recipes/Deployment test - aaaaaaaa.md"
# Recreate with the same volumes and deliberately broken optional settings.
printf '%s\n' '{"time_zone":"Invalid/Zone","ollama_local_only":true,"ollama_url":"invalid","ollama_model":"test","openai_base_url":"https://example.invalid/v1","openai_model":"test","openai_api_key":"fixture-only"}' \
  >"$work/data/options.json"
check_install restored
echo 'Store configuration, container startup, Ingress isolation and storage recovery passed.'
