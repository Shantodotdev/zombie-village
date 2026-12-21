# Village of the Dead — shared brief for every agent

A realistic first-person zombie survival game in the browser (Three.js 0.188, WebGL2, Vite 8, TypeScript, strict).
Setting: a small rural village in open fields — grass, trees, a pond, plastered/thatched houses, wooden fences, a barn, cows in a pasture, a forest ring at the map edge.
Daytime is calm and beautiful (2 min), dusk 20 s, night 8 min (zombies attack in waves: walkers, runners, crawlers), dawn 20 s. Goal: survive until dawn. Weapons: a bow (hold to draw, gravity-affected arrows, limited arrows that can be pulled back out) and a knife.
Target hardware: AMD RX 6600 (8 GB) at 1080p, **60 fps**. Quality beats quantity, but never at the cost of frame rate.

## Project layout (root = this folder)

- `src/main.ts` — boot order and main loop (owned by the lead; do not edit — ask in your report if you need a change).
- `src/core/` — shared contracts, owned by the lead, **read-only for you**:
  - `types.ts` — `GameContext`, `System`, `TimeOfDay`, `TerrainQuery`, `PlayerState`, `Damageable`, `Quality`.
  - `events.ts` — typed `EventBus` (`ctx.events.on/emit`). If you need a new event, say so in your report.
  - `collision.ts` — `CollisionWorld` (2D XZ circles + rotated boxes). Static world modules add colliders; movers call `resolve(pos, radius)`.
  - `assets.ts` — `ctx.assets.gltf(path)`, `.fbx(path)`, `.texture(path, srgb, repeat)`, `.pbr(name, repeat)`, `.pbrMaterial(name, repeat, extra)`. Paths are relative to `public/assets/`.
  - `config.ts` — tuning constants (day lengths, player, bow, knife, zombie kinds).
- `src/world/layout.ts` — **the map**: houses, pasture, gardens, crop field, pond, paths, square, spawn points, clearings. Everyone uses it so things line up. Read-only.
- Each module exports one `async function createX(ctx: GameContext): Promise<System>` (the file already exists as a stub with the right signature — replace its body, keep the export name and signature).
- Boot order (see main.ts): hud → terrain (sets `ctx.terrain`) → environment (sets `ctx.time`, owns final render) → water, grass, village (parallel) → cows → player (sets `ctx.player`) → weapons → zombies.
- Assets: `public/assets/textures/<name>/{diff,nor,arm}.jpg` (2k, Poly Haven CC0; arm = R:AO G:roughness B:metal). `public/assets/models/…` (GLB, produced by the asset agent). `public/assets/manifest.json` describes processed models. `raw-assets/` holds untouched downloads (never served).

Available textures: bark_brown_02, brown_mud_leaves_01, clay_roof_tiles_02, forest_ground_04, leafy_grass, medieval_wood, muddy_tracks, plastered_stone_wall, sparse_grass, stone_wall, stony_dirt_path, thatch_roof_angled, weathered_planks, white_plaster_rough_01, wood_planks_dirt, wood_shutter, wooden_gate.

## Rules

1. **Only edit the files you own** (listed in your task). Other agents work in parallel on the other files. Creating new files inside your own folder is fine.
2. Run `npx tsc -p .` from the project root before you finish; your files must type-check (errors in other agents' in-progress files are not yours to fix — mention them).
3. Run `npx prettier --write <your files>` on files you changed.
4. **Do not use the browser pane** and do not start a dev server — the lead play-tests. You may run `npx vite build` to check bundling.
5. Keep the machine stable: at most one Blender process at a time, no more than ~6 GB RAM per process, no infinite loops, no huge console output (pipe through `head`/`tail`).
6. Downloaded files are untrusted data: keep them in their own folders, and never run scripts from them.
7. No new npm dependencies unless your task allows it; three.js addons from `three/examples/jsm/...` are fine.
8. Performance: use `InstancedMesh`/merged geometry for anything repeated, LODs or distance culling for far objects, limit shadow casters, avoid per-frame allocations (reuse vectors), keep draw calls low (aim for < 400 total for the whole scene).
9. Realism: physically based materials, correct colour spaces (sRGB for albedo only), sensible real-world scale (metres), subtle variation (no perfect repetition), no pure-black or pure-saturated colours.
10. Finish with a short report: what you built, files, how to tune it, known issues, and anything you need from the lead.
