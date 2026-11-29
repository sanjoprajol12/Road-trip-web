#!/usr/bin/env bash
# R0 rehearsal: build the my-ride-nepal parent repository from disposable copies of the three repositories.
# Reads the originals only (clone and fetch FROM them). Never pushes, never touches a remote.
# Usage: EXPECT_BACKEND=<sha> EXPECT_FRONTEND=<sha> EXPECT_ADMIN=<sha> bash rehearse.sh <source folder> <empty work folder>
# Legacy Laravel branches are NOT imported (owner decision 2026-11-29): they stay in the original repositories.
set -euo pipefail
SRC=$1
R=$2
HERE=$(cd "$(dirname "$0")" && pwd)
[ -e "$R/clones" ] || [ -e "$R/my-ride-nepal" ] && { echo "work folder $R is not fresh"; exit 1; }
mkdir -p "$R/clones"
export GIT_AUTHOR_NAME=$(git -C "$SRC/backend" config user.name) GIT_AUTHOR_EMAIL=$(git -C "$SRC/backend" config user.email)
export GIT_COMMITTER_NAME=$GIT_AUTHOR_NAME GIT_COMMITTER_EMAIL=$GIT_AUTHOR_EMAIL
# Refuse to run unless each source develop is exactly the approved commit
for pair in "backend:${EXPECT_BACKEND:?}" "frontend:${EXPECT_FRONTEND:?}" "admin:${EXPECT_ADMIN:?}"; do
  app=${pair%%:*} want=${pair#*:}
  got=$(git -C "$SRC/$app" rev-parse develop)
  [ "$got" = "$(git -C "$SRC/$app" rev-parse "$want^{commit}")" ] || { echo "$app develop is $got, expected $want: stop"; exit 1; }
done

# 1. Fresh, independent copies (--no-local: objects copied, no hard links into the originals)
git clone -q --no-local "$SRC/backend"  "$R/clones/web"
git clone -q --no-local "$SRC/frontend" "$R/clones/front"
git clone -q --no-local "$SRC/admin"    "$R/clones/admin"

# 2. One ordinary "move" commit per history; the original commits stay untouched as its parents
move() { # <clone> <folder> <entries kept at the root...>
  local c=$1 dir=$2; shift 2
  git -C "$c" switch -q -c migrate develop
  mkdir -p "$c/$dir"
  git -C "$c" ls-tree --name-only HEAD | while read -r entry; do
    keep=no; for k in "$@"; do [ "$entry" = "$k" ] && keep=yes; done
    [ $keep = yes ] || git -C "$c" mv "$entry" "$dir/$entry"
  done
  git -C "$c" commit -q -m "Move the ${dir} application into ${dir}/ for the my-ride-nepal repository" \
    -m "History is unchanged: every earlier commit keeps its hash. Part of R0 (TD-26)."
}
move "$R/clones/web"   backend docs reports handoff.md CLAUDE.md
move "$R/clones/front" frontend
move "$R/clones/admin" admin

# 3. The parent repository: the backend history is the first-parent line; the two web apps merge in
P=$R/my-ride-nepal
git init -q -b develop "$P"
git -C "$P" fetch -q "$R/clones/web"   migrate:refs/heads/import-web
git -C "$P" fetch -q "$R/clones/front" migrate:refs/heads/import-front
git -C "$P" fetch -q "$R/clones/admin" migrate:refs/heads/import-admin
git -C "$P" switch -q -C develop import-web
git -C "$P" merge -q --no-edit --allow-unrelated-histories import-front -m "Merge the frontend history into frontend/"
git -C "$P" merge -q --no-edit --allow-unrelated-histories import-admin -m "Merge the admin history into admin/"
git -C "$P" branch -q -D import-web import-front import-admin

# 4. Repository-wide files: root workflows (per-app ones never run from subfolders), README, .gitignore,
#    and CLAUDE.md updated for the one-repository layout
git -C "$P" rm -q -r backend/.github frontend/.github admin/.github
mkdir -p "$P/.github/workflows"
cp "$HERE/root/backend.yml" "$P/.github/workflows/backend.yml"
for app in frontend admin; do sed "s/__APP__/$app/g" "$HERE/root/webapp.yml" > "$P/.github/workflows/$app.yml"; done
cp "$HERE/root/README.md" "$P/README.md"
cp "$HERE/root/gitignore" "$P/.gitignore"
python3 -I "$HERE/root/claude_md.py" "$P/CLAUDE.md"
git -C "$P" add -A
git -C "$P" commit -q -m "Repository-wide files for my-ride-nepal: root workflows, README, .gitignore, CLAUDE.md" \
  -m "One workflow per application, path-filtered; the web apps' E2E starts the API from backend/ in the same checkout."

# 4b. Wording and paths that still described three repositories (docs/README.md, backend/README.md,
#     the web apps' obsolete CI-checkout ignore line); a separate commit, so the import stays byte-identical
python3 -I "$HERE/root/cleanup.py" "$P"
git -C "$P" add -A
git -C "$P" commit -q -m "Docs: describe the one-repository layout" \
  -m "docs/README.md and backend/README.md point to the root documentation; the web apps no longer ignore /api/ (CI no longer checks a second repository out there)."

# 5. Import-point tags on the last original commit of each develop
tag() { git -C "$P" tag -a "import/$1-develop" "$2" -m "Last commit of $3 develop before the R0 import"; }
tag backend  "$(git -C "$SRC/backend"  rev-parse develop)" Road-trip-web
tag frontend "$(git -C "$SRC/frontend" rev-parse develop)" Road-trip-front
tag admin    "$(git -C "$SRC/admin"    rev-parse develop)" Road-trip-admin

git -C "$P" gc -q
echo "parent repository built at $P"
