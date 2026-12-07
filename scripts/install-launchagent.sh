#!/bin/bash
# Installs (or reinstalls) the LaunchAgent that runs scripts/refresh.sh every day at 06:00 local time.
# Run on the machine that publishes, from its checkout:   scripts/install-launchagent.sh
# Remove with:   launchctl bootout gui/$(id -u)/$LABEL && rm ~/Library/LaunchAgents/$LABEL.plist
set -euo pipefail

LABEL="${LABEL:-com.dumpleduff.cinema-refresh}"
REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
HOUR="${HOUR:-6}"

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
    <string>$REPO/scripts/refresh.sh</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key><string>/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin</string>
  </dict>
  <key>StartCalendarInterval</key>
  <dict>
    <key>Hour</key><integer>$HOUR</integer>
    <key>Minute</key><integer>0</integer>
  </dict>
  <!-- refresh.sh writes its own log (~/Library/Logs/cinema-refresh.log); this one only catches startup errors. -->
  <key>StandardOutPath</key><string>$HOME/Library/Logs/cinema-refresh.launchd.log</string>
  <key>StandardErrorPath</key><string>$HOME/Library/Logs/cinema-refresh.launchd.log</string>
</dict>
</plist>
EOF
plutil -lint "$PLIST"
launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$PLIST"
echo "installed $LABEL: runs $REPO/scripts/refresh.sh daily at $HOUR:00"
echo "run now:  launchctl kickstart gui/$(id -u)/$LABEL"
