# Player

The person who plays: walking, running, jumping, wading and swimming, health and stamina, and the camera. The feature also holds `sfx`, the sound calls that most of the game uses.

## How it works

- `createPlayer` in `src/features/player/player.ts` sets `ctx.player` and `ctx.playing`, so it must run after terrain and environment and before weapons and zombies.
- `update` runs every frame in this order: input, stamina, horizontal velocity, collision (`ctx.physics.shove`, `ctx.crowd.block`, `ctx.collision.resolve`), vertical motion or `swim`, footsteps, health regeneration, then `applyCamera`.
- `ctx.playing` follows the pointer lock (`onLockChange`). A click takes the lock after `game-start`. Losing focus releases it, which pauses the game.
- `damage(amount, from)` is how anything hurts the player. It shakes the view, plays the cry, emits `player-damaged`, and on zero health calls `die`, which emits `player-died`. `deathUpdate` then tips the camera over.
- The river: `currentAt` gives the water's speed and `carry` eases towards it. `footing` gives a float line in deep water.
- `src/features/player/status.ts` holds plain shared objects. `playerStatus` is written by the player and read by weapons, zombies, effects and the HUD. `weaponStatus` is written by weapons. `kickCamera` adds a jolt that `applyCamera` consumes on the next frame.
- `src/features/player/audio.ts`: `sfx.*` plays a recording through `play` from the audio feature, and some calls fall back to synthesised `noise` and `tone` (`synth`). The menu and map use `noise` and `tone` directly.

## Rules that must hold

- `ctx.player.position` is at eye height, not at the feet. The feet are `playerStatus.feetY`.
- The body position and the camera position differ by head bob, landing and breathing. Aim from the camera; measure distances to the body.
- Never make the game easier, not even as a side effect (owner's decision). This includes movement speed, stamina, regeneration and `noise`, which the zombies hear.
- People, animals and the player bump into each other (owner's decision). Keep the `ctx.crowd.block` step.
- The river is strong enough to carry the player away (owner's decision).
- Steps sound from where the feet are (owner's decision): `sfx.footstep` picks the surface under the listener and alternates a small pan.
- Small damage (the bites of a fire) must stay cheap in effects: below a threshold `damage` shakes less and cries less often.
- Audio only starts from a user gesture (`resumeAudio`). Calls before that do nothing.
- `playerStatus` objects are shared and mutated in place. Do not replace them.
- `flames.ts` in effects uses the standing and crouching eye heights as its own numbers. Change it together with `EYE_STAND` and `EYE_CROUCH`.
- Weapons set the camera field of view; the player only reads it to slow the look while zoomed.
- `?debug` adds `window.__look(yaw, pitch)`, which the play-tests use to aim without a pointer lock.
- `sfx` names and arguments are used by many features. Search all callers before changing one.

## Tuning

- `PLAYER` in `src/core/config.ts`: speeds, jump, gravity, health, regeneration.
- `EYE_STAND`, `EYE_CROUCH`, `MOUSE_BASE`, `STAMINA_DRAIN`, `STAMINA_REGEN`, `STEP_LEN`, `MOVER`, `MAX_WADE` in `player.ts`.
- Spring and bob numbers are inline in `applyCamera` in `player.ts`.
- Levels of single sounds: `sfx`, `synth` and `VOICES` in `audio.ts`.

## Checking a change

- `./game play river`, with `swim`, `cross` or `look`: `swim` reports drift, crossing and the bridge; `cross` sends the dead over the river; `look` takes pictures of the river.
- There is no play-test for walking, stamina, damage or sounds on dry land. Use `./game shot` for the view, and play to feel the rest.

<!-- structure:code-map:start (generated from feature.yaml) -->

## Where the code is

- **Code:** `src/features/player/`
- **Play-tests:** `./game play river`

**Other features may import:** `src/features/player/audio.ts`, `src/features/player/player.ts`, `src/features/player/status.ts`.

**Uses:** [Audio](../audio/README.md), [Fire, smoke and impacts](../effects/README.md), [Ground](../ground/README.md).

**Used by:** [Animals](../animals/README.md), [Fire, smoke and impacts](../effects/README.md), [HUD, menus and map](../hud/README.md), [Physics](../physics/README.md), [River, pond, bridge and mill](../river/README.md), [Village](../village/README.md), [Villagers](../villagers/README.md), [Bow and knife](../weapons/README.md), [Zombies](../zombies/README.md).

**Big files (search them, don't read them whole):**

- `src/features/player/audio.ts`: Synthesised effects and the sfx calls used across the game; search noise, tone, synth, VOICES, sfx
- `src/features/player/player.ts`: Movement, collision, swimming, health and camera; search createPlayer, damage, update, swim, applyCamera, deathUpdate

<!-- structure:code-map:end -->
