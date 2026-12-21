#!/bin/sh
# Headless smoke test of the zombie system (stub context, no GPU). Run from the project root.
set -e
npx rolldown tools/zombies/smoke.ts -o /tmp/zombies-smoke.mjs --platform node --format esm >/dev/null
node /tmp/zombies-smoke.mjs
