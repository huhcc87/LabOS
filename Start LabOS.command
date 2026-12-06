#!/bin/zsh
# Double-click to start LabOS on this Mac. Keep this window open; press Ctrl+C here to stop.
cd "$(dirname "$0")"
(
  # Open the browser once the site is up (waits up to ~2 minutes).
  for _ in $(seq 1 120); do curl -fs -m 1 http://127.0.0.1:5173 >/dev/null 2>&1 && { open http://localhost:5173; break; }; sleep 1; done
) &
./run-local.sh
