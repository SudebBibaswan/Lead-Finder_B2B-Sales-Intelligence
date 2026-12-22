#!/bin/bash
# Double-click to run the Outreach Agent on http://localhost:3000
# Your keys live in outreach-settings.txt (same folder). Don't put keys in this file.
cd "$(dirname "$0")"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
clear
echo "== Outreach Agent =="

if ! command -v npm >/dev/null 2>&1; then
  echo "Node.js is not installed. Opening nodejs.org: install the LTS version, then double-click this file again."
  open "https://nodejs.org/en/download"
  read -n 1 -s -r -p "Press any key to close."; exit 1
fi

SETTINGS="outreach-settings.txt"
# Load every NAME=value line from the settings file into the environment (Next.js reads them from here).
while IFS= read -r line || [ -n "$line" ]; do
  line="${line%$'\r'}"
  case "$line" in ''|\#*) continue ;; esac
  name="${line%%=*}"; value="${line#*=}"
  value="$(echo "$value" | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//' -e 's/^"\(.*\)"$/\1/')"
  [[ "$name" =~ ^[A-Z_][A-Z0-9_]*$ ]] && export "$name=$value"
done < "$SETTINGS"

missing=""
for k in SUPABASE_SERVICE_ROLE_KEY GEMINI_API_KEY TAVILY_API_KEY HUNTER_API_KEY; do
  [ -z "${!k}" ] && missing="$missing $k"
done
if [ -n "$missing" ]; then
  echo ""
  echo "Still empty in $SETTINGS:$missing"
  echo "Opening it in TextEdit. Paste each key right after its = sign, save with Cmd+S, then double-click this file again."
  open -e "$SETTINGS"
  read -n 1 -s -r -p "Press any key to close."; exit 1
fi
echo "Keys found."

if [ ! -d node_modules ]; then
  echo "Installing packages (first run only, about a minute)..."
  npm install || { echo "npm install failed. Copy the error above to Claude."; read -n 1 -s -r -p "Press any key to close."; exit 1; }
fi

# Stop an older copy of THIS app still holding port 3000 (matched by its folder, so nothing else is touched)
HERE="$(pwd)"
for pid in $(lsof -ti tcp:3000 -sTCP:LISTEN 2>/dev/null); do
  cmd="$(ps -p "$pid" -o command= 2>/dev/null)"
  cwd="$(lsof -a -p "$pid" -d cwd -Fn 2>/dev/null | sed -n 's/^n//p')"
  if [[ "$cwd" == "$HERE"* ]] || [[ "$cmd" == *"$HERE"* ]] || [[ "$cmd" == *next-server* ]]; then
    echo "Stopping an older copy of the app (process $pid)..."
    kill "$pid" 2>/dev/null; sleep 2
    lsof -ti tcp:3000 -sTCP:LISTEN >/dev/null 2>&1 && kill -9 "$pid" 2>/dev/null && sleep 1
  else
    echo "Port 3000 is used by another program:"
    echo "  process $pid: $cmd"
    echo "  folder: $cwd"
    echo "Close that program (or copy these lines to Claude), then double-click this file again."
    read -n 1 -s -r -p "Press any key to close."; exit 1
  fi
done

( sleep 10; open "http://localhost:3000" ) &
echo "Starting on http://localhost:3000. Keep this window open; close it to stop the app."
PORT=3000 npm run dev -- --port 3000
