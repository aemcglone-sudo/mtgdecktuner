#!/usr/bin/env bash
# One-time setup on macOS: run Commander Tuner in the background at every login,
# auto-updating from GitHub (scripts/dev-sync.sh). Undo with scripts/uninstall-mac-autostart.sh.
set -euo pipefail
REPO="$(cd "$(dirname "$0")/.." && pwd)"
LABEL="com.commandertuner.dev"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
LOG="$HOME/Library/Logs/commander-tuner.log"
NODE_BIN="$(command -v node || true)"
if [ -z "$NODE_BIN" ]; then echo "Node.js not found. Install it from https://nodejs.org first."; exit 1; fi
NODE_DIR="$(dirname "$NODE_BIN")"

mkdir -p "$HOME/Library/LaunchAgents" "$HOME/Library/Logs"
cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>$REPO/scripts/dev-sync.sh</string>
  </array>
  <key>WorkingDirectory</key><string>$REPO</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key><string>$NODE_DIR:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>
    <key>HOME</key><string>$HOME</string>
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>StandardOutPath</key><string>$LOG</string>
  <key>StandardErrorPath</key><string>$LOG</string>
</dict>
</plist>
EOF

# Replace any running copy, then start it now. bootout finishes asynchronously, so wait for the
# old copy to unload before loading the new one (otherwise bootstrap fails with "5: Input/output error").
DOMAIN="gui/$(id -u)"
launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
for _ in $(seq 1 30); do
  launchctl print "$DOMAIN/$LABEL" >/dev/null 2>&1 || break
  sleep 0.5
done
loaded=""
for _ in 1 2 3 4 5; do
  if launchctl bootstrap "$DOMAIN" "$PLIST" 2>/dev/null; then loaded=1; break; fi
  sleep 1
done
if [ -z "$loaded" ]; then
  if launchctl print "$DOMAIN/$LABEL" >/dev/null 2>&1; then
    # Still loaded from before: restart it in place (same script path, so it runs the new code).
    launchctl kickstart -k "$DOMAIN/$LABEL"
  else
    echo "Could not start the background service. Try again in a few seconds."
    exit 1
  fi
fi

echo "Starting Commander Tuner in the background (log: $LOG)…"
for _ in $(seq 1 90); do
  if curl -s -o /dev/null http://localhost:3000; then
    echo "Running. It will start automatically at every login and update itself from GitHub."
    open "http://localhost:3000"
    exit 0
  fi
  sleep 1
done
echo "It did not come up within 90 seconds. Last lines of the log:"
tail -n 30 "$LOG"
exit 1
