#!/usr/bin/env bash
# R0 rehearsal verification. Usage: bash verify.sh <source folder> <work folder>
# Prints PASS/FAIL per check with its evidence. Reads the originals only.
set -uo pipefail
SRC=$1
R=$2
P=$R/my-ride-nepal
fails=0
pass() { echo "PASS  $*"; }
fail() { echo "FAIL  $*"; fails=$((fails + 1)); }
g() { git -C "$P" "$@"; }

declare -A APP_REPO=([backend]=backend [frontend]=frontend [admin]=admin)

echo "== 1/2. Histories preserved, original hashes unchanged"
for app in backend frontend admin; do
  tip=$(git -C "$SRC/$app" rev-parse develop)
  n=$(git -C "$SRC/$app" rev-list --count develop)
  missing=0
  for c in $(git -C "$SRC/$app" rev-list develop); do
    [ "$(g cat-file -t "$c" 2>/dev/null)" = commit ] && g merge-base --is-ancestor "$c" develop || missing=$((missing + 1))
  done
  [ $missing = 0 ] && pass "$app: all $n original develop commits present with the same hashes and reachable from develop (tip ${tip:0:7})" \
    || fail "$app: $missing of $n original commits missing"
  # Byte-for-byte: the raw commit object (tree, parents, author, message, trailers) is identical
  [ "$(git -C "$SRC/$app" cat-file commit "$tip" | sha1sum)" = "$(g cat-file commit "$tip" | sha1sum)" ] \
    && pass "$app: tip commit object identical" || fail "$app: tip commit object differs"
done
g cat-file commit 8a8c7f5 | grep -q '^Co-Authored-By: Claude' && pass "admin 8a8c7f5 kept as published (trailer present)" || fail "admin 8a8c7f5 changed"

echo "== 3. Branches and legacy references"
heads=$(g branch --format='%(refname:short)' | tr '\n' ' ')
[ "$heads" = "develop " ] && pass "only branch is develop; no legacy/* imported (owner decision)" || fail "unexpected branches: $heads"
# The legacy branches must still be in the ORIGINAL repositories, unchanged (read-only ls-remote)
for spec in "backend main 8f2638b" "backend laravel-develop-2026-11-27 c84ae88" "admin main f4a5bf0" "admin laravel-develop-2026-11-27 4fcd155"; do
  set -- $spec
  got=$(git -C "$SRC/$1" ls-remote origin "refs/heads/$2" | cut -c1-7)
  [ "$got" = "$3" ] && pass "legacy $2 still in the original $1 repository on GitHub ($got)" || fail "legacy $2 in $1 is '$got', expected $3"
done
for app in backend frontend admin; do
  [ "$(git -C "$SRC/$app" tag | wc -l)" = 0 ] && pass "$app had no tags to carry over" || fail "$app has tags: import them"
done

echo "== 4. Import-point tags"
for app in backend frontend admin; do
  t=import/$app-develop
  [ "$(g cat-file -t "$t" 2>/dev/null)" = tag ] || { fail "$t missing or not annotated"; continue; }
  [ "$(g rev-parse "$t^{commit}")" = "$(git -C "$SRC/$app" rev-parse develop)" ] && pass "$t -> $(g rev-parse --short "$t^{commit}") ($app develop tip)" || fail "$t points elsewhere"
done

echo "== 5. Directory structure and content"
IMPORT=$(g rev-parse ":/^Merge the admin history into admin/")
echo "   content compared at the import merge ${IMPORT:0:7}; later commits checked separately"
echo "   root: $(g ls-tree --name-only develop | tr '\n' ' ')"
for app in backend frontend admin; do
  tip=$(git -C "$SRC/$app" rev-parse develop)
  if [ $app = backend ]; then
    # docs, reports, handoff.md, CLAUDE.md moved to the root; CLAUDE.md is rewritten in the root commit
    orig=$(git -C "$SRC/$app" ls-tree -r "$tip" | grep -v -P '\t(docs/|reports/|handoff\.md$|CLAUDE\.md$|\.github/)' | sed 's#\t#\tbackend/#')
    moved=$(git -C "$SRC/$app" ls-tree -r "$tip" | grep -P '\t(docs/|reports/|handoff\.md$)')
    now_moved=$(g ls-tree -r "$IMPORT" -- docs reports handoff.md)
    [ "$moved" = "$now_moved" ] && pass "backend docs/, reports/, handoff.md identical at the root ($(echo "$moved" | wc -l) files)" || fail "moved backend docs differ"
  else
    orig=$(git -C "$SRC/$app" ls-tree -r "$tip" | grep -v -P '\t\.github/' | sed "s#\t#\t$app/#")
  fi
  now=$(g ls-tree -r "$IMPORT" -- "$app/" | grep -v -P "\t$app/\.github/")
  [ "$orig" = "$now" ] && pass "$app/: $(echo "$now" | wc -l) files, every blob identical to $app develop (only .github/ moved to the root)" \
    || { fail "$app/ content differs"; diff <(echo "$orig") <(echo "$now") | head -5; }
done
changed=$(g diff --no-renames --name-only "$IMPORT" develop | LC_ALL=C sort | tr '\n' ' ')
expected=".github/workflows/admin.yml .github/workflows/backend.yml .github/workflows/frontend.yml .gitignore CLAUDE.md README.md admin/.github/workflows/ci.yml admin/.gitignore admin/README.md backend/.github/workflows/ci.yml backend/README.md docs/README.md docs/architecture/SYSTEM_ARCHITECTURE.md frontend/.github/workflows/ci.yml frontend/.gitignore frontend/README.md "
[ "$changed" = "$expected" ] && pass "after the import, only the planned files change: $changed" || fail "unexpected changes after the import: $changed"
for f in .github/workflows/backend.yml .github/workflows/frontend.yml .github/workflows/admin.yml README.md .gitignore CLAUDE.md docs/architecture/REPOSITORY_MIGRATION_PLAN.md; do
  g cat-file -e "develop:$f" 2>/dev/null && pass "root file $f" || fail "root file $f missing"
done
for app in backend frontend admin; do g cat-file -e "develop:$app/.github" 2>/dev/null && fail "$app/.github still present" || pass "$app/.github removed (GitHub runs only root workflows)"; done
g cat-file -e develop:package.json 2>/dev/null && fail "root package.json exists" || pass "no root package.json"
for app in backend frontend admin; do g cat-file -e "develop:$app/package-lock.json" && pass "$app has its own package.json and lockfile" || fail "$app lockfile"; done
python3 -I -c "import yaml,sys; [yaml.safe_load(open(f)) for f in sys.argv[1:]]" "$P"/.github/workflows/*.yml && pass "the three workflows parse as YAML" || fail "workflow YAML"
refs=$(g grep -n -I -i -E 'backend/docs|backend/handoff|backend/reports|Road-trip-web\.git|BACKEND_REPO_TOKEN|backend repository|separate git repositor|three separate repositor' develop -- . ':!docs/architecture/REPOSITORY_MIGRATION_PLAN.md' ':!reports/' ':!handoff.md' ':!docs/architecture/TECHNICAL_DECISIONS.md' ':!docs/architecture/IMPLEMENTATION_ROADMAP.md' | grep -v 'moved there from three separate repositories' | wc -l)
echo "   references to the old layout outside the plan, reports and handoff: $refs (listed below; to update in the G4 docs commit)"
g grep -n -I -i -E 'backend/docs|backend/handoff|backend/reports|Road-trip-web\.git|BACKEND_REPO_TOKEN|backend repository|separate git repositor|three separate repositor' develop -- . ':!docs/architecture/REPOSITORY_MIGRATION_PLAN.md' ':!reports/' ':!handoff.md' ':!docs/architecture/TECHNICAL_DECISIONS.md' ':!docs/architecture/IMPLEMENTATION_ROADMAP.md' | grep -v 'moved there from three separate repositories' | cut -c1-150 | sed 's/^/     /'

echo "== 7. API clients present"
for app in frontend admin; do
  for f in src/lib/api/client.ts src/lib/api/schema.d.ts; do g cat-file -e "develop:$app/$f" && pass "$app/$f tracked" || fail "$app/$f missing"; done
done

echo "== 8. No secrets, .env files, generated or unrelated content"
paths=$(g rev-list --all --objects | awk 'NF>1{print $2}' | sort -u)
envs=$(echo "$paths" | grep -E '(^|/)\.env($|\.)' | grep -v -E '\.example$')
[ -z "$envs" ] && pass "no .env file in any commit of any branch" || { fail "env files in history:"; echo "$envs" | sed 's/^/     /'; }
gen_dev=$(g ls-tree -r --name-only develop | grep -E '(^|/)(node_modules|dist|coverage|test-results|playwright-report|blob-report|\.vite)/|\.tsbuildinfo$|\.log$')
[ -z "$gen_dev" ] && pass "no generated build or test output on develop" || { fail "generated files on develop:"; echo "$gen_dev" | head | sed 's/^/     /'; }
gen_all=$(echo "$paths" | grep -E '(^|/)(node_modules|dist|coverage|test-results|playwright-report)/' | cut -d/ -f1-3 | sort -u)
[ -z "$gen_all" ] && pass "no generated output in any branch" || { echo "NOTE  generated paths in legacy history (old Laravel/Vue repositories):"; echo "$gen_all" | head | sed 's/^/     /'; }
python3 -I - "$SRC" "$P" <<'PY'
import re, subprocess, sys
src, p = sys.argv[1], sys.argv[2]
vals = set()
for f in ['.env', '.env.e2e', '.env.infra', '.env.migrate', '.env.migrate.e2e', '.env.test']:
    for line in open(f'{src}/backend/{f}'):
        m = re.match(r'^(\w+)=(.*)$', line.strip())
        if not m: continue
        k, v = m.groups(); u = re.match(r'^\w+://[^:]+:([^@]+)@', v)
        if u: vals.add(u.group(1))
        elif any(x in k for x in ('PASSWORD', 'SECRET', 'KEY')): vals.add(v)
vals = {v for v in vals if len(v) >= 8}
hist = subprocess.run(['git', '-C', p, 'log', '--all', '-p', '--format=%H'], capture_output=True, text=True, errors='ignore').stdout
hits = sum(v in hist for v in vals)
print(('PASS' if hits == 0 else 'FAIL') + f'  real local secret values in the whole history (all branches): {hits} of {len(vals)} checked')
pat = re.compile(r'-----BEGIN [A-Z ]*PRIVATE KEY|AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{30,}|github_pat_|xox[bp]-|sk_live_')
found = sorted({m.group(0)[:12] for m in pat.finditer(hist)})
print(('PASS' if not found else 'FAIL') + f'  common key patterns in history: {found or "none"}')
PY
unrelated=$(g ls-tree --name-only develop | grep -v -x -E 'backend|frontend|admin|docs|reports|\.github|README\.md|CLAUDE\.md|handoff\.md|\.gitignore')
[ -z "$unrelated" ] && pass "develop root holds only the planned entries" || fail "unexpected root entries: $unrelated"

echo "== 9. Integrity and clean status"
g fsck --full --no-progress >/dev/null 2>&1 && pass "git fsck --full: no errors" || fail "fsck"
[ -z "$(g status --porcelain)" ] && pass "git status clean" || fail "git status not clean: $(g status --porcelain | head -3)"
orig_n=$(( $(git -C "$SRC/backend" rev-list --count develop) + $(git -C "$SRC/frontend" rev-list --count develop) + $(git -C "$SRC/admin" rev-list --count develop) ))
[ "$(g rev-list --count develop)" = $((orig_n + 7)) ] && pass "develop commits: $(g rev-list --count develop) = $orig_n originals + 3 moves + 2 merges + root commit + clean-up commit" || fail "commit count $(g rev-list --count develop)"
echo "   history through the move: $(g log --follow --format=%h -- backend/src/app.ts | tr '\n' ' ')"
echo "   blame reaches original commits: $(g blame --line-porcelain -- frontend/src/main.tsx | grep -c '^author ') lines, commits $(g blame -s -- frontend/src/main.tsx | cut -c1-8 | sort -u | tr '\n' ' ')"

echo "== 10. Originals untouched"
for app in backend frontend admin; do
  diff -q "$R/before-$app.refs" <(git -C "$SRC/$app" for-each-ref --format='%(objectname) %(refname)') >/dev/null \
    && diff -q "$R/before-$app.status" <(git -C "$SRC/$app" status --porcelain) >/dev/null \
    && pass "$app: every ref and the working-tree status identical to before the rehearsal" || fail "$app changed during the rehearsal"
  git -C "$SRC/$app" remote get-url origin | grep -q "sanjoprajol12/Road-trip-" && pass "$app remote unchanged: $(git -C "$SRC/$app" remote get-url origin)" || fail "$app remote"
done

echo "== result: $fails failure(s)"
exit $fails
