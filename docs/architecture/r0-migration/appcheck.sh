#!/usr/bin/env bash
# Clean-clone application checks for the parent repository.
# Usage: bash appcheck.sh <parent repository> <empty clone folder> <folder holding backend .env.test and .env.e2e>
# Each application is installed, tested and built alone from its own folder; then the browser tests run
# against an API started from the clone's backend/. Port 4001 must be free.
set -uo pipefail
P=$1 C=$2 ENVSRC=$3
fails=0
git clone -q --no-local "$P" "$C" || exit 1
cp "$ENVSRC/.env.test" "$ENVSRC/.env.e2e" "$C/backend/"   # untracked, git-ignored
for app in backend frontend admin; do
  (cd "$C/$app" && npm ci --silent >/dev/null 2>&1 && npm run check > "$C/../check-$app.log" 2>&1) \
    && echo "PASS  $app/: npm ci && npm run check ($(grep -h -o -E 'Tests +[0-9]+ passed' "$C/../check-$app.log" | tr -s ' '), $(grep -h -o 'found [0-9]* vulnerabilities' "$C/../check-$app.log"))" \
    || { echo "FAIL  $app/ check (see check-$app.log)"; fails=$((fails + 1)); }
done
(cd "$C/backend" && nohup npm run start:e2e > "$C/../e2e-api.log" 2>&1 &)
for i in $(seq 1 60); do curl -sf http://localhost:4001/health/ready >/dev/null && break; sleep 0.5; done
pid=$(ss -ltnp | grep ':4001 ' | grep -o 'pid=[0-9]*' | cut -d= -f2)
[ "$(readlink /proc/$pid/cwd)" = "$C/backend" ] && echo "PASS  E2E API served from the clone's backend/" || { echo "FAIL  API not from the clone"; fails=$((fails + 1)); }
for app in frontend admin; do
  (cd "$C/$app" && OPENAPI_SOURCE=../backend/openapi.json npm run api:types >/dev/null 2>&1 && git diff --exit-code --quiet src/lib/api/schema.d.ts) \
    && echo "PASS  $app: generated API types identical to backend/openapi.json (API contract unchanged)" || { echo "FAIL  $app types drift"; fails=$((fails + 1)); }
  out=$(cd "$C/$app" && E2E_API_URL=http://localhost:4001 npx playwright test --project=chromium --project=firefox --project=mobile 2>&1 | grep -E '^\s+[0-9]+ (passed|failed|flaky)' | tr -s ' ' | paste -sd' ')
  if echo "$out" | grep -q -E '[0-9]+ passed' && ! echo "$out" | grep -q -E 'failed|flaky'; then echo "PASS  $app e2e (chromium, firefox, mobile):$out"
  else echo "FAIL  $app e2e: '${out:-no result}'"; fails=$((fails + 1)); fi
done
kill "$pid" 2>/dev/null
st=$(git -C "$C" status --porcelain) && [ -z "$st" ] && echo "PASS  clone status clean after installs, builds and tests" || { echo "FAIL  clone status not clean"; fails=$((fails + 1)); }
echo "NOTE  WebKit not run (system libraries missing); GitHub Actions not run here"
echo "== app checks: $fails failure(s)"
exit $fails
