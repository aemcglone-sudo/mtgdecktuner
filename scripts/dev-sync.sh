#!/usr/bin/env bash
# Run the dev server and pull new commits from GitHub every SYNC_INTERVAL seconds.
# Next.js dev reloads changed files on its own; if dependencies change, this
# reinstalls them. The server restarts after every update. Stop everything with Ctrl+C.
set -u
set -m # background jobs get their own process group, so we can stop the whole server
SELF="$(cd "$(dirname "$0")" && pwd)/$(basename "$0")"
cd "$(dirname "$0")/.."
INTERVAL="${SYNC_INTERVAL:-30}"
APP_URL="http://localhost:${PORT:-3000}/api/decks"
STAMP="node_modules/.ct-lock-hash"

# Files that tools rewrite on their own; local changes to them must never block an update.
GENERATED=(package-lock.json apps/web/next-env.d.ts)
discard_generated() {
  for f in "${GENERATED[@]}"; do git checkout -q -- "$f" 2>/dev/null || true; done
}

# Install exactly what package-lock.json says (npm ci never rewrites the lockfile),
# but only when it changed since the last install.
ensure_deps() {
  local want have
  want=$(git hash-object package-lock.json)
  have=$(cat "$STAMP" 2>/dev/null || true)
  if [ "$want" != "$have" ] || [ ! -d node_modules ]; then
    echo "[sync] Installing dependencies…"
    if npm ci --no-audit --no-fund; then
      echo "$want" > "$STAMP"
    else
      echo "[sync] npm ci failed; trying npm install."
      npm install --no-audit --no-fund && echo "$want" > "$STAMP"
      discard_generated
    fi
  fi
}

start_server() {
  npm run dev &
  DEV_PID=$!
}
stop_server() {
  kill -- "-$DEV_PID" 2>/dev/null
  wait "$DEV_PID" 2>/dev/null
}
trap 'echo; echo "[sync] Stopping."; stop_server; exit 0' INT TERM HUP

discard_generated
git pull --ff-only -q 2>&1 | sed 's/^/[sync] /'
ensure_deps
start_server
echo "[sync] Running $(git log -1 --format='%h %s'). Checking GitHub for updates every ${INTERVAL}s."
STARTED=$(date +%s)
FAILS=0
while true; do
  # Sleep in the background and wait: a foreground sleep would take the terminal's
  # Ctrl+C for itself, and bash would only run the trap after it finished.
  sleep "$INTERVAL" &
  wait $!

  # Watchdog: bring the app back if it stopped (e.g. a crash or running out of memory), or if it has
  # stopped answering for three checks in a row. Skipped during the first two minutes after a start.
  if ! kill -0 "$DEV_PID" 2>/dev/null; then
    echo "[sync] The app stopped; starting it again."
    start_server
    STARTED=$(date +%s)
    FAILS=0
  elif [ $(( $(date +%s) - STARTED )) -gt 120 ]; then
    if curl -s -o /dev/null --max-time 15 "$APP_URL"; then
      FAILS=0
    else
      FAILS=$((FAILS + 1))
      if [ "$FAILS" -ge 3 ]; then
        echo "[sync] The app isn't answering; restarting it."
        stop_server
        start_server
        STARTED=$(date +%s)
        FAILS=0
      fi
    fi
  fi

  before=$(git rev-parse HEAD)
  discard_generated
  if ! out=$(git pull --ff-only -q 2>&1); then
    echo "[sync] Could not pull updates: $out"
    continue
  fi
  after=$(git rev-parse HEAD)
  [ "$before" = "$after" ] && continue
  echo "[sync] Updated: $(git log -1 --format='%h %s')"
  # Restart on every update: the dev server's live reload can get stuck reloading a page in a loop
  # when new pages arrive while it runs. A restart takes a few seconds; refresh the browser after.
  echo "[sync] Restarting the app with the update."
  stop_server
  # This script itself changed: run the new version (bash keeps the old one in memory otherwise).
  if git diff --name-only "$before" "$after" | grep -q '^scripts/dev-sync.sh$'; then
    echo "[sync] The update changed this script; reloading it."
    ensure_deps
    exec /bin/bash "$SELF"
  fi
  if git diff --name-only "$before" "$after" | grep -qE '(^|/)package(-lock)?\.json$'; then
    echo "[sync] Dependencies changed: reinstalling."
    ensure_deps
  fi
  start_server
  STARTED=$(date +%s)
  FAILS=0
done
