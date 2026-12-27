#!/bin/sh
# Starts Coreloom UML from the files of a release, the way Coreloom Hub does, twice: the second time on
# the data of the first. SKIP_BUILD=1 uses the images that are there. Nobody can sign in: the suite
# `test:coreloom-auth` of the API does it.
set -eu
cd "$(dirname "$0")/.."

work=$(mktemp -d)
key=only-for-tests-only-for-tests-only
export COMPOSE_PROJECT_NAME=coreloom-uml-test
export APP_KEY=$key LLM_KEYS_ENCRYPTION_KEYS=$key AGENT_SECRETS_ENCRYPTION_KEYS=$key
export WEBHOOK_SECRETS_ENCRYPTION_KEYS=$key DB_PASSWORD=only-for-tests E2B_API_KEY=
export APP_URL=http://127.0.0.1:8494
export OIDC_ISSUER=http://auth.invalid/oidc OIDC_CLIENT_ID=uml OIDC_CLIENT_SECRET=only-for-tests
export COMPOSE_FILE="$work/compose.yaml:scripts/test-hub.compose.yaml"

finish() {
  status=$?
  [ "$status" -eq 0 ] || docker compose logs --no-color || true
  docker compose down --volumes || true
  rm -rf "$work"
}
trap finish EXIT

if [ -z "${SKIP_BUILD:-}" ]; then
  docker build --quiet --file apps/api/Dockerfile --target runtime --tag coreloom-uml-api:test .
  docker build --quiet --file apps/web/Dockerfile --tag coreloom-uml-web:test .
fi
sh scripts/render-hub-release.sh 0.0.0-test coreloom-uml-api:test coreloom-uml-web:test \
  postgres:17.12-alpine3.25 redis:7.4.11-alpine "$work"

answers() { curl -fsS "$APP_URL$1" | grep -F "$2"; }
check() {
  docker compose up --detach --wait --wait-timeout 300 "$@"
  answers /api/health '"status":"ok"'
  answers /api/auth/options '"coreloomAuth":true'
  answers /projects '<title>Coreloom UML</title>'
  answers /env.js "\"$APP_URL/api\""
  # The API, not the pages: this address has to reach it for people to come back signed in.
  curl -sS -o /dev/null -w '%{redirect_url}' "$APP_URL/auth/callback" | grep -F auth_error=expired
  docker compose ps --status running --services | grep -x worker
}
sql() { docker compose exec -T postgres psql -U uml -d uml -tAc "$1"; }

check
sql "insert into users (email, password, created_at) values ('ada@coreloom.test', '-', now())"
echo "== Again, on the same data"
check --force-recreate
[ "$(sql 'select email from users')" = ada@coreloom.test ]
