# Fire, smoke and impacts

What fire, smoke and blows look like: flames with their sparks, light and roar, drifting smoke, and the drops, rings, dust, chips and sparks thrown up by impacts. Every other feature draws these through here.

## How it works

- **Flames.** `flames.light(at, size, seconds)` (`src/features/effects/flames.ts`) returns a `Flame`. The owner moves `f.at` each frame, may change `size` and `left`, and sets `left = 0` to put it out. `createFlames` draws all of them in one instanced call and moves one point light to the blaze nearest the camera.
- **Also run by `createFlames`.** Sparks, the smoke (`createSmoke`), the fire sound and the burning of the player (`scald`).
- **Burning the player.** A flame with a `body` hurts whoever stands close; flames of one body count once. Fires that stay put register in `hearths` (the bonfire does). Flames with `body` null, such as on an arrow, do not hurt.
- **Smoke.** `smoke.puff` (`src/features/effects/smoke.ts`) writes into a fixed ring of puffs. Each frame they are moved by the wind, sorted back to front and drawn in one call. `smoke.busy` is the live count; callers puff less when it is high.
- **Impacts.** `impact.burst`, `impact.ring` and `impact.splash` (`src/features/effects/impact.ts`) use one pool of points. `rings` is read by the water shader.

## Rules that must hold

- Stepping into the flames of a burning zombie hurts, even once it has fallen (`docs/GAME.md`). Set `f.body` on such flames and keep it when they are handed to the body left behind.
- Burning bodies smoke, at night too (`docs/GAME.md`). Puffs are lit by sky and fire colours set in `createSmoke`; black smoke disappears against the night without them.
- Night exposure is much higher than day exposure. Test colours of smoke and bits in both.
- Pools are fixed. When flames run out, `light` drops the oldest, so a holder must treat `left <= 0` as gone and light a new one (as `Ablaze` does). Smoke and impacts overwrite their oldest.
- Keep it batched: one mesh per kind of effect, one flame light. A light or mesh per fire breaks the frame rate, and changing the number of lights rebuilds shaders.
- `flames.light` clones `at`. Moving your own vector afterwards does nothing; copy into `f.at`.
- `impact` calls do nothing before `createImpact` has run or after its `dispose`.
- The player position is the eye position; `scald` works out the feet from it, and water under the feet prevents burns.
- `flameMaterial` and `flameGeometry` are also used by the bonfire. The vertex shader works without the `aLean` attribute; keep that.
- The per-frame loops write into existing typed arrays and scratch objects. Do not allocate per particle.

## Tuning

- Damage and reach of fire on the player: `BURNS` in `flames.ts`.
- Flame and spark limits: `MAX`, `SPARKS` in `flames.ts`. Flame colours and shape: `flameMaterial`; brightness by night and day: `FLAME_GAIN` (the material's `uGain`). The owner asked for fire with body, but not harsh: keep the edges soft.
- Smoke limit and wind: `MAX`, `WIND` in `smoke.ts`; rise, growth and fading: `createSmoke` and `smoke.puff`.
- Look of each burst (colour, size, life, speed, gravity): `LOOK` in `impact.ts`; ring count: `RING_COUNT`.
- How a body burns (where flames sit, spread, charring): `src/features/zombies/ablaze.ts`.

## Checking a change

- `./game play fire`: lighting arrows at the fire and burning the dead, in pictures.
- Impacts and splashes have no play-test listed here. Use `./game shot`, which also reports the frame rate and errors.

<!-- structure:code-map:start (generated from feature.yaml) -->

## Where the code is

- **Code:** `src/features/effects/`
- **Play-tests:** `./game play fire`

**Other features may import:** `src/features/effects/flames.ts`, `src/features/effects/impact.ts`, `src/features/effects/smoke.ts`.

**Uses:** [Player](../player/README.md).

**Used by:** [Animals](../animals/README.md), [Physics](../physics/README.md), [Player](../player/README.md), [River, pond, bridge and mill](../river/README.md), [Village](../village/README.md), [Villagers](../villagers/README.md), [Bow and knife](../weapons/README.md), [Zombies](../zombies/README.md).

<!-- structure:code-map:end -->
