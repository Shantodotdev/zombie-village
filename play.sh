#!/bin/bash
# Starts the game and opens it in the browser.
cd "$(dirname "$(readlink -f "$0")")" || exit 1
command -v npx >/dev/null || for d in "$HOME"/.nvm/versions/node/*/bin "$HOME/.local/share/fnm/aliases/default/bin" "$HOME/.volta/bin"; do
  [ -x "$d/npx" ] && PATH="$d:$PATH"
done
[ -d node_modules ] || npm install || exit 1
if curl -s -o /dev/null http://localhost:5173; then
  xdg-open http://localhost:5173
  exit 0
fi
(for _ in $(seq 60); do curl -s -o /dev/null http://localhost:5173 && xdg-open http://localhost:5173 && break; sleep 0.5; done) &
exec npx vite --port 5173 --strictPort
