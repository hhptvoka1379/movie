#!/bin/bash
# Daily unattended refresh: scrape, merge, validate, publish to the `live` branch (GitHub Pages serves it).
#
#   scripts/refresh.sh                  run from any checkout that has the deploy key configured
#   REFRESH_NO_PUSH=1 scripts/refresh.sh  do everything except the push (for testing)
#   CODE_REF=origin/some-branch ...     build `live` from that code instead of the automatic choice
#
# `live` = the code branch + one data commit, rebuilt and force-pushed (with a lease) on every run.
# Nothing here ever writes to `main`.
#
# The whole script is one function: `git checkout` below replaces this file on disk while bash is running it,
# and bash reads scripts lazily. A function body is parsed completely before it starts.

main() {
  set -euo pipefail

  local repo log lock code_ref live_sha
  repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
  log="${REFRESH_LOG:-$HOME/Library/Logs/cinema-refresh.log}"
  lock="${TMPDIR:-/tmp}/cinema-refresh.lock"

  # The script owns its log: trim it before opening, never while another process holds it open.
  mkdir -p "$(dirname "$log")"
  if [ -f "$log" ]; then tail -n 2000 "$log" > "$log.tmp" && mv "$log.tmp" "$log"; fi
  exec >> "$log" 2>&1
  echo
  echo "=== refresh $(date '+%Y-%m-%d %H:%M:%S %Z') (pid $$) ==="

  # One run at a time. A lock left by a crashed run is taken over when its pid is gone.
  if ! mkdir "$lock" 2>/dev/null; then
    local holder
    holder="$(cat "$lock/pid" 2>/dev/null || true)"
    if [ -n "$holder" ] && kill -0 "$holder" 2>/dev/null; then
      echo "another refresh is running (pid $holder); exiting"
      exit 0
    fi
    echo "taking over stale lock from pid ${holder:-unknown}"
    rm -rf "$lock"
    mkdir "$lock"
  fi
  echo $$ > "$lock/pid"
  # A failed run is otherwise silent: tell whoever is at the Mac.
  trap 'rc=$?; rm -rf "'"$lock"'"; echo "=== exit $rc ($(date +%H:%M:%S)) ==="
        if [ "$rc" != 0 ] && command -v osascript >/dev/null; then
          osascript -e "display notification \"Exit $rc. See ~/Library/Logs/cinema-refresh.log\" with title \"Cinema refresh failed\"" || true
        fi' EXIT

  cd "$repo"

  # The checkout below is forced and rewrites data/ and assets/posters: never do that over someone's work.
  local branch
  branch="$(git rev-parse --abbrev-ref HEAD)"
  if [ "$branch" != live ] && [ -n "$(git status --porcelain --untracked-files=no -- . ':!scrape/logs')" ]; then
    echo "uncommitted changes on branch $branch: commit or stash them first"
    exit 1
  fi

  # Network may be slow right after the machine wakes or the router restarts.
  local attempt
  for attempt in 1 2 3; do
    if git fetch --prune --quiet origin; then break; fi
    if [ "$attempt" = 3 ]; then echo "git fetch failed 3 times"; exit 1; fi
    sleep $((attempt * 30))
  done

  # Until feat/auto-refresh is merged into main, run its code; afterwards (or once it is deleted) run main.
  if [ -n "${CODE_REF:-}" ]; then
    code_ref="$CODE_REF"
  elif git rev-parse --verify --quiet origin/feat/auto-refresh >/dev/null \
       && ! git merge-base --is-ancestor origin/feat/auto-refresh origin/main; then
    code_ref=origin/feat/auto-refresh
  else
    code_ref=origin/main
  fi
  live_sha="$(git rev-parse --verify --quiet origin/live || true)"
  echo "code: $code_ref ($(git rev-parse --short "$code_ref")); live: $( [ -n "$live_sha" ] && echo "${live_sha:0:7}" || echo "none yet" )"

  git checkout --quiet --force -B live "$code_ref"
  git clean -fdxq -- data assets/posters

  # Previous state = what is published now, so failed cinemas keep their rows.
  if [ -n "$live_sha" ]; then
    rm -rf data assets/posters
    git restore --source="$live_sha" --worktree -- data assets/posters
  fi

  cd scrape
  npm ci --silent --no-audit --no-fund
  npx --no-install playwright install chromium

  local rc=0
  node run.mjs || rc=$?
  # 1 = some cinemas errored (they keep their previous rows); 2 = refused to write.
  if [ "$rc" -gt 1 ]; then echo "run.mjs failed (exit $rc)"; exit 1; fi

  # run.mjs reads no per-showing price from WebTic; this fills them in. A failure only costs prices.
  if [ "$rc" -le 1 ] && [ -f ../data/showtimes.tmp.json ]; then
    node fetch-prices-fast.mjs --data ../data/showtimes.tmp.json --evidence "${TMPDIR:-/tmp}/cinema-prices-fast.json" \
      || echo "fetch-prices-fast.mjs failed; publishing without the missing WebTic prices"
  fi

  if [ -f ../.env ]; then
    node posters.mjs --in ../data/showtimes.tmp.json --out ../data/posters.tmp.json \
      || { echo "posters.mjs failed; keeping the previous posters"; rm -f ../data/posters.tmp.json; }
  else
    echo "no .env: posters not refreshed"
  fi

  node check.mjs
  cd "$repo"

  git add -- data/showtimes.json data/posters.json assets/posters
  if ! git diff --cached --quiet; then
    git -c user.name=cinema-bot -c user.email=cinema-bot@users.noreply.github.com \
      commit --quiet -m "data: refresh $(date +%Y-%m-%d)"
  fi

  if [ -n "$live_sha" ] && [ "$(git rev-parse 'HEAD^{tree}')" = "$(git rev-parse "$live_sha^{tree}")" ]; then
    echo "nothing changed since the published version; not pushing"
    exit 0
  fi

  if [ -n "${REFRESH_NO_PUSH:-}" ]; then
    echo "REFRESH_NO_PUSH set: built live at $(git rev-parse --short HEAD), not pushing"
    exit 0
  fi

  # The lease makes the push fail if another run published in the meantime; the next run starts fresh.
  if [ -n "$live_sha" ]; then
    git push --quiet --force-with-lease="live:$live_sha" origin live
  else
    git push --quiet origin live
  fi
  echo "published live at $(git rev-parse --short HEAD)"
}

main "$@"
exit
