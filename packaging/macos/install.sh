#!/bin/bash
# Vibe for macOS: installs this folder as ~/Applications/Vibe and runs it in the background with launchd, starting
# when you sign in. Run it again from a newer download to upgrade; your data (~/Library/Application Support/Vibe)
# is kept.
#
#   ./install.sh               install or upgrade, then start
#   ./install.sh --uninstall   stop and remove the app (your data is kept)
#   VIBE_PORT=9000 ./install.sh   use another port (default 8484)
set -euo pipefail

LABEL="uk.vibems.server"
APP_DIR="$HOME/Applications/Vibe"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
LOG_DIR="$HOME/Library/Logs/Vibe"
HERE="$(cd "$(dirname "$0")" && pwd)"
DOMAIN="gui/$(id -u)"

stop() {
  launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
}

if [ "${1:-}" = "--uninstall" ]; then
  stop
  rm -f "$PLIST"
  rm -rf "$APP_DIR"
  echo "Vibe is removed. Your library and settings are still in ~/Library/Application Support/Vibe."
  exit 0
fi

if [ ! -x "$HERE/vibe" ]; then
  echo "Run this from the extracted vibe-<version>-macos-<arch> folder." >&2
  exit 1
fi

if ! command -v ffmpeg >/dev/null 2>&1 && [ ! -x /opt/homebrew/bin/ffmpeg ] && [ ! -x /usr/local/bin/ffmpeg ]; then
  echo "Note: FFmpeg was not found. Vibe needs it to convert video and make thumbnails."
  echo "      Install Homebrew (https://brew.sh), then: brew install ffmpeg"
  echo
fi

stop
mkdir -p "$APP_DIR" "$HOME/Library/LaunchAgents" "$LOG_DIR"
# A new web/ and help/ replace the old ones completely; nothing else of the old version is kept.
rm -rf "$APP_DIR/web" "$APP_DIR/help" "$APP_DIR/fonts"
if [ "$HERE" != "$APP_DIR" ]; then cp -R "$HERE"/. "$APP_DIR"/; fi
# Downloads from a browser are quarantined, and macOS then refuses to start the unsigned server.
xattr -dr com.apple.quarantine "$APP_DIR" 2>/dev/null || true

PORT_ENV=""
if [ -n "${VIBE_PORT:-}" ]; then
  PORT_ENV="<key>VIBE_PORT</key><string>${VIBE_PORT}</string>"
fi

cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key><array><string>$APP_DIR/vibe</string></array>
  <key>WorkingDirectory</key><string>$APP_DIR</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key><string>/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>
    $PORT_ENV
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
  <key>ProcessType</key><string>Interactive</string>
  <key>StandardOutPath</key><string>$LOG_DIR/vibe.log</string>
  <key>StandardErrorPath</key><string>$LOG_DIR/vibe.log</string>
</dict>
</plist>
EOF

launchctl bootstrap "$DOMAIN" "$PLIST"
echo "Vibe is running and starts each time you sign in."
echo "Open http://localhost:${VIBE_PORT:-8484} (or http://<this Mac's name>.local:${VIBE_PORT:-8484} from other devices)."
echo "Logs: $LOG_DIR/vibe.log"
