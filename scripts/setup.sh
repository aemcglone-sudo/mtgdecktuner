#!/usr/bin/env bash
# One-time setup for Commander Tuner on macOS or Linux (on Windows, run it in WSL).
# Checks what you need, installs the app's packages and creates your settings file. Safe to run again.
set -u
cd "$(dirname "$0")/.."

ok() { printf '  \033[32m✓\033[0m %s\n' "$1"; }
warn() { printf '  \033[33m!\033[0m %s\n' "$1"; }
fail() { printf '  \033[31m✗\033[0m %s\n' "$1"; }

echo "Commander Tuner setup"
echo

# 1. Node.js 22.12 or newer (required).
if ! command -v node >/dev/null 2>&1; then
  fail "Node.js is not installed. Install Node 22 or newer from https://nodejs.org (the LTS download), then run this again."
  exit 1
fi
NODE_V=$(node -p 'process.versions.node')
if ! node -e 'const [a,b]=process.versions.node.split(".").map(Number); process.exit(a>22||(a===22&&b>=12)?0:1)'; then
  fail "Node.js $NODE_V is too old: the app needs 22.12 or newer. Install the LTS from https://nodejs.org, then run this again."
  exit 1
fi
ok "Node.js $NODE_V"

# 2. Java 17 or newer (only for simulations and the play table).
JAVA_OK=0
if command -v java >/dev/null 2>&1; then
  JV=$(java -version 2>&1 | grep -m1 'version "' | sed -E 's/.*version "([0-9]+)(\.[0-9]+)*.*/\1/')
  if [ "${JV:-0}" -ge 17 ] 2>/dev/null; then ok "Java $JV"; JAVA_OK=1
  else warn "Java ${JV:-?} found; simulations and the play table need Java 17 or newer (https://adoptium.net)."; fi
else
  warn "Java not found. Decks, audits and tuning work without it; simulations and the play table need Java 17+ (https://adoptium.net)."
fi

# 3. Forge (only for simulations and the play table). The app also finds it by itself in these folders.
FORGE=""
SET_DIR="${FORGE_DIR:-$(grep -E '^FORGE_DIR=' apps/web/.env.local 2>/dev/null | tail -1 | cut -d= -f2- | tr -d '"')}"
if [ -n "$SET_DIR" ] && ls "$SET_DIR"/forge-gui-desktop-*-jar-with-dependencies.jar >/dev/null 2>&1; then FORGE="$SET_DIR"; fi
for root in /Applications "$HOME/Applications" "$HOME" "$HOME/Downloads" "$HOME/Desktop"; do
  [ -n "$FORGE" ] && break
  [ -d "$root" ] || continue
  hit=$(find "$root" -maxdepth 3 -name 'forge-gui-desktop-*-jar-with-dependencies.jar' 2>/dev/null | sort | tail -1)
  if [ -n "$hit" ]; then FORGE=$(dirname "$hit"); break; fi
done
if [ -n "$FORGE" ]; then ok "Forge found in $FORGE"
else
  warn "Forge not found. For simulations and the play table: download the latest Forge desktop release from"
  echo "      https://github.com/Card-Forge/forge/releases and unpack it into your home folder or Applications."
  echo "      The app finds it by itself (or set FORGE_DIR in apps/web/.env.local)."
fi

# 4. The app's packages.
echo
echo "Installing packages (a minute or two the first time)…"
if npm install --no-audit --no-fund; then ok "Packages installed"
else fail "npm install failed (see above)."; exit 1; fi

# 5. Settings file.
ENV=apps/web/.env.local
if [ -f "$ENV" ]; then ok "Settings file exists: $ENV (left as is)"
else cp apps/web/.env.example "$ENV"; ok "Created $ENV"; fi

echo
echo "Done. Next:"
echo "  • Optional AI features: open $ENV and add a key for Claude (ANTHROPIC_API_KEY) or set AI_PROVIDER"
echo "    for another provider. Everything else works without one. See \"AI providers\" in README.md."
echo "  • Start the app:  npm run start:app     then open http://localhost:3000"
[ "$JAVA_OK" = 1 ] && [ -n "$FORGE" ] || echo "  • Simulations and the play table need Java 17+ and Forge (see the notes above)."
