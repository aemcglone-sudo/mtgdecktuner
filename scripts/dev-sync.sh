#!/usr/bin/env bash
# Run the app and pull new commits from GitHub every SYNC_INTERVAL seconds. Stop everything with Ctrl+C.
# By default the app runs as a production build (fast pages, no compiling on first visit): each update is
# built into a spare folder while the running app keeps serving, then the app switches to it. If a build
# fails, the app keeps running the last good build. APP_MODE=dev runs the slower dev server instead.
set -u
set -m # background jobs get their own process group, so we can stop the whole server
SELF="$(cd "$(dirname "$0")" && pwd)/$(basename "$0")"
cd "$(dirname "$0")/.."
# Only one copy may run: two copies kill each other's app every 30 s (each sees the other's server
# on the port as "old" and stops it). The background service started at login is usually the one.
LOCK="apps/web/data/dev-sync.pid"
mkdir -p "$(dirname "$LOCK")"
if [ -f "$LOCK" ]; then
  other=$(cat "$LOCK" 2>/dev/null)
  if [ -n "$other" ] && [ "$other" != "$$" ] && kill -0 "$other" 2>/dev/null && ps -p "$other" -o command= 2>/dev/null | grep -q "dev-sync"; then
    echo "[sync] The app is already running (another copy of this script, process $other; usually the one your Mac"
    echo "[sync] starts at login). Open http://localhost:${PORT:-3000}. Its log: ~/Library/Logs/commander-tuner.log"
    echo "[sync] Not starting a second copy: two copies would keep restarting each other's app."
    exit 0
  fi
fi
echo "$$" > "$LOCK"
INTERVAL="${SYNC_INTERVAL:-30}"
APP_URL="http://localhost:${PORT:-3000}/api/decks"
BUSY_URL="http://localhost:${PORT:-3000}/api/busy"

# True while simulations are playing: a Forge "sim" process is running, or the app says a run or a
# store night is in progress (between a night's tables no Forge process runs for a few seconds).
# Restarting then would kill the games, so updates and the watchdog wait.
sim_busy() {
  pgrep -f -- " sim -D " >/dev/null 2>&1 && return 0
  curl -s --max-time 5 "$BUSY_URL" 2>/dev/null | grep -q '"busy":true'
}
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

APP_PORT="${PORT:-3000}"
STATUS="apps/web/data/sync-status.json"
# Recorded for the app's footer: when updates were last checked, and why one failed.
write_status() {
  mkdir -p "$(dirname "$STATUS")"
  local msg
  msg=$(printf '%s' "${2:-}" | tr '\n"\\' "  '" | cut -c1-300)
  printf '{"checkedAt":"%s","ok":%s,"message":"%s","commit":"%s"}\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$1" "$msg" "$(git rev-parse --short HEAD)" > "$STATUS"
}

# Anything still listening on the app's port (e.g. a server left over from an earlier start).
port_pids() { lsof -ti "tcp:$APP_PORT" -sTCP:LISTEN 2>/dev/null; }

MODE="${APP_MODE:-prod}"
WEB="apps/web"
SLOT_FILE="$WEB/data/build-slot"
# The build the app runs: "<folder> <commit>", e.g. ".next-a 452c9b8".
current_slot() { cut -d' ' -f1 "$SLOT_FILE" 2>/dev/null; }
built_commit() { cut -d' ' -f2 "$SLOT_FILE" 2>/dev/null; }
# Build this commit into the folder the app is not using. Prints nothing on success; on failure, the
# last lines of the build output (for the footer) and returns 1.
build_app() {
  local cur next log
  cur=$(current_slot)
  next=.next-a
  [ "$cur" = ".next-a" ] && next=.next-b
  log="$WEB/data/build.log"
  echo "[sync] Building $(git log -1 --format='%h') (the app keeps running meanwhile)…"
  rm -rf "$WEB/$next"
  if (cd "$WEB" && NEXT_DIST_DIR="$next" npx next build) > "$log" 2>&1; then
    NEXT_SLOT="$next"
    return 0
  fi
  # The errors, not the last lines: every build ends with a page of harmless Turbopack warnings.
  BUILD_ERROR=$(grep -m1 -iE "error|failed" "$log" | cut -c1-200)
  echo "[sync] The build failed (full output: $log):"
  { grep -iE -m8 "error|failed" "$log" || tail -15 "$log"; } | sed 's/^/[sync]   /'
  return 1
}

start_server() {
  # A leftover server on the port would keep serving old code while the new one can't start.
  local stale
  stale=$(port_pids)
  if [ -n "$stale" ]; then
    echo "[sync] Port $APP_PORT is busy with an old server; stopping it."
    kill $stale 2>/dev/null; sleep 2; kill -9 $(port_pids) 2>/dev/null
  fi
  local slot
  slot=$(current_slot)
  if [ "$MODE" = "prod" ] && [ -n "$slot" ] && [ -d "$WEB/$slot" ]; then
    echo "[sync] Starting the app (production build $(built_commit))."
    NEXT_DIST_DIR="$slot" npm run start -w @commander-tuner/web &
  else
    [ "$MODE" = "prod" ] && echo "[sync] No working build yet: starting the slower dev server for now."
    npm run dev &
  fi
  DEV_PID=$!
}
# Production: build the current commit if it isn't built yet, and on success switch the app to it.
# Returns 1 when the build failed (the app keeps what it runs now).
build_and_switch() {
  [ "$MODE" = "prod" ] || return 0
  [ "$(built_commit)" = "$(git rev-parse --short HEAD)" ] && [ -d "$WEB/$(current_slot)" ] && return 0
  build_app || return 1
  echo "$NEXT_SLOT $(git rev-parse --short HEAD)" > "$SLOT_FILE"
  # Keep the old folder until the next build replaces it (a page that's open may still load from it).
  return 0
}
# Stop the app and wait at most 15 s; then force it. Never wait forever (that used to stall updates).
stop_server() {
  [ -n "${DEV_PID:-}" ] || return 0
  kill -- "-$DEV_PID" 2>/dev/null
  local i=0
  while kill -0 "$DEV_PID" 2>/dev/null && [ $i -lt 15 ]; do sleep 1; i=$((i + 1)); done
  if kill -0 "$DEV_PID" 2>/dev/null; then
    echo "[sync] The app didn't stop within 15 s; forcing it."
    kill -9 -- "-$DEV_PID" 2>/dev/null
  fi
  wait "$DEV_PID" 2>/dev/null
  local left
  left=$(port_pids)
  [ -n "$left" ] && kill -9 $left 2>/dev/null
  DEV_PID=""
}
release_lock() { [ "$(cat "$LOCK" 2>/dev/null)" = "$$" ] && rm -f "$LOCK"; }
trap 'echo; echo "[sync] Stopping."; stop_server; release_lock; exit 0' INT TERM HUP

discard_generated
git pull --ff-only -q 2>&1 | sed 's/^/[sync] /'
write_status true ""
ensure_deps
if ! build_and_switch; then write_status false "The update was downloaded but didn't build; the app runs the last good version. ${BUILD_ERROR:-See apps/web/data/build.log.}"; fi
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
  elif sim_busy; then
    # Busy playing games: a slow answer is expected; don't "rescue" the app by killing the run.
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

  # Don't update (which restarts the app) while simulations are playing: it would kill them.
  if sim_busy; then
    if [ "${WAITING:-0}" = 0 ]; then echo "[sync] A simulation is running; updates wait until it finishes."; fi
    WAITING=1
    write_status true "Updates are waiting until the running simulation finishes."
    continue
  fi
  WAITING=0
  before=$(git rev-parse HEAD)
  discard_generated
  if ! out=$(git pull --ff-only -q 2>&1); then
    echo "[sync] Could not pull updates: $out"
    write_status false "Could not download updates: $out"
    continue
  fi
  after=$(git rev-parse HEAD)
  if [ "$before" = "$after" ]; then
    # Nothing new. Keep saying so in the footer while the latest commit still hasn't built.
    if [ "$MODE" = "prod" ] && [ -n "$(built_commit)" ] && [ "$(built_commit)" != "$(git rev-parse --short HEAD)" ]; then
      write_status false "The latest update didn't build; the app runs the last good version ($(built_commit)). ${BUILD_ERROR:-See apps/web/data/build.log.}"
    else
      write_status true ""
    fi
    continue
  fi
  write_status true ""
  echo "[sync] Updated: $(git log -1 --format='%h %s')"
  # This script itself changed: run the new version (bash keeps the old one in memory otherwise).
  if git diff --name-only "$before" "$after" | grep -q '^scripts/dev-sync.sh$'; then
    echo "[sync] The update changed this script; reloading it."
    stop_server
    ensure_deps
    exec /bin/bash "$SELF"
  fi
  if git diff --name-only "$before" "$after" | grep -qE '(^|/)package(-lock)?\.json$'; then
    echo "[sync] Dependencies changed: reinstalling."
    # New packages can't be installed under a running server; it's down until the build is done.
    stop_server
    ensure_deps
  fi
  # Build first, while the app keeps running; restart only onto a build that worked.
  if ! build_and_switch; then
    write_status false "The update was downloaded but didn't build; the app runs the last good version. ${BUILD_ERROR:-See apps/web/data/build.log.}"
    [ -z "${DEV_PID:-}" ] && start_server
    continue
  fi
  echo "[sync] Restarting the app with the update."
  stop_server
  start_server
  STARTED=$(date +%s)
  FAILS=0
done
