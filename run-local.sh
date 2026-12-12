#!/usr/bin/env bash
# LabOS — run everything on this Mac, free, no accounts.
#   ./run-local.sh            start database + website (data is kept between runs)
#   ./run-local.sh --admin    also create the first admin account (asks for a password)
#   ./run-local.sh --backup   save all your data to backups/ (run while the app is running)
#   ./run-local.sh --local-only  keep the website on this Mac (by default phones on the same Wi-Fi
#                             can open it, so label QR codes open the sample on a phone camera)
# Open http://localhost:5173 when it says "ready". Press Ctrl+C to stop.
#
# The database is Convex's free local backend (127.0.0.1:3210). It stores data on this Mac in
# ~/.convex. It does NOT touch the cloud deployment. The old Python backend is not used by the app.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
cd "$ROOT/frontend"
export CONVEX_AGENT_MODE=anonymous

command -v node >/dev/null || { echo "Install Node 20+ first: brew install node"; exit 1; }
[ -d node_modules ] || npm ci

# The local database must be the one the site talks to: drop any cloud deployment id so it can't pick that.
if [ -f .env.local ] && grep -q '^CONVEX_DEPLOYMENT=' .env.local && ! grep -q '^CONVEX_DEPLOYMENT=anonymous' .env.local; then
  cp .env.local ".env.local.cloud-backup"
  grep -v '^CONVEX_DEPLOYMENT=' .env.local > .env.local.tmp && mv .env.local.tmp .env.local
  echo "Saved your old .env.local as frontend/.env.local.cloud-backup"
fi

if [ "${1:-}" = "--backup" ]; then
  # Needs the database running (run ./run-local.sh in another terminal first).
  mkdir -p "$ROOT/backups"
  OUT="$ROOT/backups/labos-$(date +%Y%m%d-%H%M%S).zip"
  npx convex export --path "$OUT" && echo "Backup saved: $OUT (restore with: npx convex import --replace $OUT)"
  exit 0
fi

# One-time sign-in link: no password. Works once, expires in 10 minutes. Only this Mac's terminal can make one.
make_login_link() {
  read -r -p "Account email: " EMAIL
  ARGS="$(EMAIL="$EMAIL" node -e 'process.stdout.write(JSON.stringify({email:process.env.EMAIL}))')"
  LINK="$(npx convex run customAuth:loginLinkFromTerminal "$ARGS" 2>/dev/null | tr -d '"' | tail -1 || true)"
  case "$LINK" in
    http*) echo "Sign-in link (works once, for 10 minutes):"; echo "  $LINK" ;;
    *) echo "No link made. Check the email (it must already have an account)."; LINK="" ;;
  esac
}
if [ "${1:-}" = "--login-link" ] && curl -fs -m 2 http://127.0.0.1:5173 >/dev/null 2>&1; then
  # LabOS is already running in another window: just make the link and open it.
  make_login_link
  [ -n "$LINK" ] && open "$LINK"
  exit 0
fi

# The website needs port 5173. If something already holds it, say so now instead of starting half of LabOS.
if lsof -tiTCP:5173 -sTCP:LISTEN >/dev/null 2>&1; then
  echo "Port 5173 is already in use, so the LabOS website can't start."
  echo "LabOS may already be open in another Terminal window: use that one, or press Ctrl+C there first."
  echo "To see what is using it: lsof -nP -iTCP:5173 -sTCP:LISTEN"
  exit 1
fi

PIDS=()
cleanup() { for p in "${PIDS[@]:-}"; do kill "$p" 2>/dev/null || true; done; }
trap cleanup EXIT INT TERM

echo "Starting the local database…"
npx convex dev >"$ROOT/.convex-local.log" 2>&1 &
PIDS+=($!)
for _ in $(seq 1 90); do
  grep -q "functions ready" "$ROOT/.convex-local.log" 2>/dev/null && break
  kill -0 "${PIDS[0]}" 2>/dev/null || { echo "Database failed to start:"; tail -20 "$ROOT/.convex-local.log"; exit 1; }
  sleep 1
done
grep -q "functions ready" "$ROOT/.convex-local.log" || { echo "Database took too long. See .convex-local.log"; exit 1; }

# Local AI: use Ollama if it is running. Pick a model with OLLAMA_MODEL=name ./run-local.sh
if curl -fs -m 2 http://127.0.0.1:11434/api/tags >/dev/null 2>&1; then
  MODEL="${OLLAMA_MODEL:-}"
  # Default: the first installed model that runs on this Mac (skip ":cloud" models, which are not local)
  [ -n "$MODEL" ] || MODEL="$(curl -fs http://127.0.0.1:11434/api/tags | grep -o '"name":"[^"]*"' | cut -d'"' -f4 | grep -v ':cloud' | grep -v 'coder\|embed' | head -1)"
  if [ -n "$MODEL" ]; then
    npx convex env set OLLAMA_MODEL "$MODEL" >/dev/null && echo "AI: using Ollama model $MODEL"
  else
    echo "AI: Ollama is running but has no chat model. Run: ollama pull llama3.1"
  fi
else
  echo "AI: Ollama is not running (open the Ollama app, or run: ollama serve). AI features use built-in answers until then."
fi

if [ "${1:-}" = "--admin" ]; then
  read -r -p "Admin email: " EMAIL
  read -r -s -p "Admin password (12+ characters): " PW; echo
  npx convex run seedProdAdmin:createAdmin "$(printf '{"email":"%s","password":"%s","full_name":"Admin"}' "$EMAIL" "$PW")"
  unset PW
fi

if [ "${1:-}" = "--reset-password" ]; then
  # Locked out? Sets a new password and clears the lock for an account in THIS (local) database.
  read -r -p "Account email: " EMAIL
  echo "Password rules: 12+ characters; mix 3 of lower/UPPER/numbers/symbols (or use 16+ characters);"
  echo "nothing common, and not your email name. Typing is visible here; run 'clear' afterwards."
  for _try in 1 2 3; do
    read -r -p "New password: " PW
    echo "  (${#PW} characters)"
    read -r -p "Type it again: " PW2
    if [ "$PW" != "$PW2" ]; then echo "The two passwords differ. Try again."; continue; fi
    ARGS="$(EMAIL="$EMAIL" PW="$PW" node -e 'process.stdout.write(JSON.stringify({email:process.env.EMAIL,new_password:process.env.PW}))')"
    if npx convex run customAuth:resetPasswordFromTerminal "$ARGS"; then break; fi
    echo "Not changed: see the reason above. Try again."
  done
  unset PW PW2 ARGS
fi

[ "${1:-}" = "--local-only" ] && export LABOS_LOCAL_ONLY=1

LINK=""
[ "${1:-}" = "--login-link" ] && make_login_link

echo "Database ready. Starting the website…"
# Point the website at THIS local database. Real env vars beat every .env file, including the tracked
# .env.development (a cloud dev URL), which Vite would otherwise prefer over .env.local.
VITE_CONVEX_URL=http://127.0.0.1:3210 VITE_CONVEX_SITE_URL=http://127.0.0.1:3211 \
  npx vite &
VITE_PID=$!
PIDS+=($VITE_PID)
sleep 3
if ! kill -0 "$VITE_PID" 2>/dev/null; then
  echo
  echo "The LabOS website didn't start: see the error above. LabOS is not running; fix that and run this again."
  exit 1
fi
[ -n "$LINK" ] && open "$LINK"
echo
echo "  LabOS is ready: http://localhost:5173"
if [ "${LABOS_LOCAL_ONLY:-}" != 1 ]; then
  echo "  Phones on the same Wi-Fi: the Network address above. Label QR codes open samples there."
fi
echo "  Stop with Ctrl+C. Database log: $ROOT/.convex-local.log"
wait
