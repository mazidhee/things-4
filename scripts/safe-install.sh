#!/bin/bash
# Installs build/Things 4.app without interrupting your agents: waits until no agent turn is
# queued or running (Dee's server stops when Things 4 quits), backs up your data, swaps the app,
# and checks that Things 4, Dee's engine and the agent server all come back.
# Run ./build.sh first. Usage: scripts/safe-install.sh [max-wait-seconds]
set -uo pipefail
cd "$(dirname "$0")/.."
MAX=${1:-1800}
APP_SUPPORT="$HOME/Library/Application Support/Things4"
DB="$APP_SUPPORT/things4.sqlite"
SERVER="$APP_SUPPORT/Server"
BACKUPS="$HOME/Library/Application Support/Things4/Backups"
mkdir -p "$BACKUPS"

busy() {
  local port
  port=$(pgrep -lf "nod/profiles/local/database/data" | grep -o "\-p [0-9]*" | awk '{print $2}' | head -1)
  [ -z "$port" ] && { echo 0; return; }
  ENGINE="$SERVER/engine" PGPORT="$port" "$SERVER/node" -e '
    const path = require("path"), fs = require("fs"), os = require("os")
    const { Client } = require(path.join(process.env.ENGINE, "node_modules/pg"))
    const st = JSON.parse(fs.readFileSync(path.join(os.homedir(), "Library/Application Support/nod/profiles/local/database/state.json")))
    const c = new Client({ host: "127.0.0.1", port: +process.env.PGPORT, user: "nod", password: st.password, database: "nod" })
    c.connect().then(() => c.query("SELECT count(*)::int AS n FROM turns WHERE status IN ($1,$2)", ["queued", "running"]))
      .then(r => { console.log(r.rows[0].n); return c.end() }).catch(() => { console.log(0); process.exit(0) })' 2>/dev/null || echo 0
}

waited=0
while [ "$(busy)" != "0" ]; do
  [ $waited -ge "$MAX" ] && { echo "Agents still working after ${MAX}s; not installing."; exit 2; }
  [ $waited -eq 0 ] && echo "Waiting for agents to finish…"
  sleep 15; waited=$((waited + 15))
done

STAMP=$(date +%Y%m%d-%H%M%S)
sqlite3 -readonly "$DB" ".backup '$BACKUPS/things4-$STAMP.sqlite'" || { echo "Backup failed; not installing."; exit 1; }
before=$(sqlite3 -readonly "$DB" "select count(*) from tasks")
ls -t "$BACKUPS"/things4-*.sqlite 2>/dev/null | tail -n +21 | while read -r old; do mv "$old" ~/.Trash/ 2>/dev/null; done

osascript -e 'quit app "Things 4"' >/dev/null 2>&1
for _ in $(seq 1 40); do pgrep -f "MacOS/Things4$|headless/serve.mjs" >/dev/null || break; sleep 1; done
rm -rf "/Applications/Things 4.app" && cp -R "build/Things 4.app" /Applications/ || { echo "Copy failed."; exit 1; }
/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f "/Applications/Things 4.app"
# Notification Center and the Dock cache the icon by bundle id: forget stale copies (the DMG stage, an old
# mounted DMG) and re-read the installed one, so notifications show the current icon, not an old one.
LSR=/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister
$LSR -dump 2>/dev/null | awk '/^path:/{sub(/^path: +/,""); sub(/ \(0x[0-9a-f]+\)$/,""); p=$0} /identifier: +com.tanay.things4$/{print p}' | sort -u |
  while IFS= read -r copy; do [ "$copy" != "/Applications/Things 4.app" ] && $LSR -u "$copy" 2>/dev/null; done
$LSR -f "/Applications/Things 4.app"
# IconServices keys an app's icon by its bundle ID alone, so its cache outlives rebuilds and kept the old
# icon in notifications; ask it to drop its cache, then restart Notification Center to re-read it.
"/Applications/Things 4.app/Contents/MacOS/Things4" --refresh-icon-cache || true
killall usernoted NotificationCenter 2>/dev/null || true
open "/Applications/Things 4.app"
for _ in $(seq 1 90); do
  [ -f "$HOME/Library/Application Support/Plain/connect.json" ] && pgrep -f "headless/serve.mjs" >/dev/null && pgrep -f "Things4/Engine/Wren" >/dev/null && break
  sleep 1
done
after=$(sqlite3 -readonly "$DB" "select count(*) from tasks")
echo "Things 4: $(pgrep -f 'MacOS/Things4$' >/dev/null && echo running || echo NOT running) · engine: $(pgrep -f 'Things4/Engine/Wren' >/dev/null && echo running || echo not running) · agent server: $(pgrep -f 'headless/serve.mjs' >/dev/null && echo running || echo not running)"
echo "To-dos: $before before, $after after. Backup: Backups/things4-$STAMP.sqlite"
