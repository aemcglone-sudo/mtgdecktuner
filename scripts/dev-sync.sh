#!/usr/bin/env bash
# Run the dev server and pull new commits from GitHub every SYNC_INTERVAL seconds.
# Next.js dev reloads changed files on its own; if dependencies change, this
# reinstalls them and restarts the server. Stop everything with Ctrl+C.
set -u
set -m # background jobs get their own process group, so we can stop the whole server
cd "$(dirname "$0")/.."
INTERVAL="${SYNC_INTERVAL:-30}"

start_server() {
  npm run dev &
  DEV_PID=$!
}
stop_server() {
  kill -- "-$DEV_PID" 2>/dev/null
  wait "$DEV_PID" 2>/dev/null
}
trap 'echo; echo "[sync] Stopping."; stop_server; exit 0' INT TERM HUP

start_server
echo "[sync] Checking GitHub for updates every ${INTERVAL}s."
while true; do
  # Sleep in the background and wait: a foreground sleep would take the terminal's
  # Ctrl+C for itself, and bash would only run the trap after it finished.
  sleep "$INTERVAL" &
  wait $!
  before=$(git rev-parse HEAD)
  # Files the dev server rewrites on its own must never block an update.
  git checkout -q -- apps/web/next-env.d.ts 2>/dev/null || true
  if ! out=$(git pull --ff-only -q 2>&1); then
    echo "[sync] Could not pull updates: $out"
    continue
  fi
  after=$(git rev-parse HEAD)
  [ "$before" = "$after" ] && continue
  echo "[sync] Updated: $(git log -1 --format=%s)"
  if git diff --name-only "$before" "$after" | grep -qE '(^|/)package(-lock)?\.json$'; then
    echo "[sync] Dependencies changed: reinstalling and restarting the app."
    stop_server
    npm install --no-fund --no-audit
    start_server
  fi
done
