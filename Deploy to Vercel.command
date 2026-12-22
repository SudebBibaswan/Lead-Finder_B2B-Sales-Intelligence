#!/bin/bash
# Double-click to put the Outreach Agent on Vercel.
# Keys are read from outreach-settings.txt and sent straight to Vercel; they are never printed.
cd "$(dirname "$0")"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
clear
echo "== Deploy Outreach Agent to Vercel =="
pause() { read -n 1 -s -r -p "Press any key to close."; exit "${1:-0}"; }

command -v npm >/dev/null 2>&1 || { echo "Node.js is missing. Install it from nodejs.org first."; pause 1; }
[ -f outreach-settings.txt ] || { echo "outreach-settings.txt not found in this folder."; pause 1; }

echo "Getting the Vercel tool (first time only)..."
npm install -g vercel@latest >/dev/null 2>&1 || true
if command -v vercel >/dev/null 2>&1; then V="vercel"; else V="npx -y vercel@latest"; fi

echo ""
echo "Step 1 of 4: sign in to Vercel. A browser window opens; approve it there."
$V whoami >/dev/null 2>&1 || $V login || { echo "Vercel sign-in didn't finish."; pause 1; }
echo "Signed in as: $($V whoami 2>/dev/null)"

echo ""
echo "Step 2 of 4: creating the project outreach-agent in your team mu-aias..."
$V link --yes --project outreach-agent --scope mu-aias >/dev/null 2>&1 || $V link --yes --scope mu-aias || { echo "Couldn't link the project. Copy the error above to Claude."; pause 1; }
echo "Linked."

echo ""
echo "Step 3 of 4: copying your keys to Vercel (values are not shown)..."
SKIP=" PORT APP_URL "
added=0
add_env() { # name value
  $V env rm "$1" production --yes >/dev/null 2>&1 || true
  printf '%s' "$2" | $V env add "$1" production >/dev/null 2>&1 && { echo "  + $1"; added=$((added+1)); } || echo "  ! could not add $1"
}
has_cron=""; has_allowed=""
while IFS= read -r line || [ -n "$line" ]; do
  line="${line%$'\r'}"
  case "$line" in ''|\#*) continue ;; esac
  name="${line%%=*}"; value="${line#*=}"
  value="$(echo "$value" | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//' -e 's/^"\(.*\)"$/\1/')"
  [[ "$name" =~ ^[A-Z_][A-Z0-9_]*$ ]] || continue
  [ -z "$value" ] && continue
  [[ "$SKIP" == *" $name "* ]] && continue
  [ "$name" = "CRON_SECRET" ] && has_cron=1
  [ "$name" = "ALLOWED_EMAIL" ] && has_allowed=1
  add_env "$name" "$value"
done < outreach-settings.txt
[ -z "$has_cron" ] && add_env CRON_SECRET "$(openssl rand -hex 32)"
[ -z "$has_allowed" ] && { echo "ALLOWED_EMAIL is empty in outreach-settings.txt. Add the email you sign in with, then run this again."; pause 1; }
echo "$added keys copied."

echo ""
echo "Step 4 of 4: building and deploying (2 to 4 minutes)..."
out=$($V deploy --prod --yes --scope mu-aias 2>&1) || { echo "$out" | tail -30; echo ""; echo "The deploy failed. Copy the lines above to Claude."; pause 1; }
echo "$out" | grep -Ei "production|aliased|https://" | tail -5
echo ""
echo "Done. Send Claude the https:// address shown above (the one after 'Production' or 'Aliased')."
pause 0
