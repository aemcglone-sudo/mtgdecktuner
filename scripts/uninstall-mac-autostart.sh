#!/usr/bin/env bash
# Stop Commander Tuner's background service and remove it from login.
LABEL="com.commandertuner.dev"
launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
rm -f "$HOME/Library/LaunchAgents/$LABEL.plist"
echo "Commander Tuner autostart removed."
