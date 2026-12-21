# Worker rules (parallel run)

Read docs/BRIEF.md too; where they differ, this file wins.

- Project root: this repo's `village-zombies` folder. Edit ONLY the files your task says you own. Other workers edit the rest right now. Never commit, never `git checkout/stash/reset` anything.
- A dev server runs at http://127.0.0.1:5173 (never start another; hot reload is off, so each page load picks up current code).
- Test and look for real with headless Chrome: helpers in `/tmp/claude-1000/s/652460354140/scratchpad/drive/` (`lib.mjs`: open/shot/overlay/sleep; `tour.mjs <prefix> <day|dusk|night|dawn> [views]`, `zed.mjs`, `sheet.sh <prefix>`). Set your own `PROFILE=<name>` env var on every run so browsers do not collide; put your own scripts in that folder with your name as prefix; always close the browser in `finally` and wrap runs in `timeout 110`. Never use the in-app browser pane.
- `?debug`: `window.__game` = GameContext (player.position is mutable), `__look(yaw, pitch)` aims (yaw 0 looks to -Z, `atan2(-dx,-dz)`), F1-F4 = day/dusk/night/dawn, F6 = time x10, F7/F8/F9 = spawn walker/runner/crawler. Click the canvas first (pointer lock works there).
- If the page fails to load because of another worker's half-saved file, wait 30 s and retry; do not fix their file.
- View your screenshots with the Read tool and judge them critically. The goal is realistic, not "done".
- Blender: at most one process of yours at a time, `-t 3` threads. No downloads. No `sleep` longer than 30 s.
- Finish with `npx tsc -p .` (your files clean) and `npx prettier --write <your ts files>`. Be fast: aim to finish within about 25 minutes of work. Report in under 200 words: what changed, how you verified it, screenshot paths, what is still wrong.
