# Sky and light

Day and night: the clock, sun, yellowish moon, clouds, lightning, fog, lights, exposure and the final picture. The background sounds of the village live here too.

## How it works

- `createEnvironment` (`src/features/sky/environment.ts`) owns it all. It sets `ctx.time` at once, adds sky, night dome, clouds, one directional light and one hemisphere light, and takes over final rendering through `render()`.
- **Clock.** `TimeSystem` (`time-of-day.ts`) runs day, dusk, night, dawn. It computes `sunDir`, `moonDir`, `nightFactor` and `horror` (how bad the night is), and emits `phase-changed` and `night-survived`. Other features only read `ctx.time`.
- **Each frame**, `update` advances the clock, the lightning (`storm.ts`) and the ambience. `render` then calls `updateLighting`, which derives every colour, intensity, fog density and post setting from the sun height, `horror`, `fogBank.thick` and `storm.flash`.
- **The one directional light** is the sun or the moon, whichever is brighter. `updateShadowFrustum` follows the camera and snaps to shadow texels.
- **Sky.** three's `Sky` is patched by `patchSkyForFog` (`skyfx.ts`) so the horizon fades into the fog colour. The night dome in the same file draws stars, the milky way and the moon. `aimMoon` places and colours the moon.
- **Clouds** (`clouds.ts`) are ray-marched into dome textures a few tiles per frame and cross-faded. A jump in the clock or light redraws a whole dome at once.
- **Sky light** is a PMREM of a cloudless sky, refreshed by `refreshEnvironment` only when the sun has moved enough.
- **Post** (`post.ts`): `SceneAoPass` (`scene-ao.ts`) renders the scene with MSAA and adds ambient occlusion, sun shafts and ground mist from depth; then bloom, the colour grade with vignette and grain, output and SMAA.
- **Lightning** is started by the horror feature with `strikeFar`.
- **Ambience** (`ambience.ts`) plays wind, bird and cricket beds and distant calls, hushed by danger, and runs the dread sound.

## Rules that must hold

- Day lasts 3 minutes and night 12 (`src/core/config.ts`).
- The night grows darker but is never so dark that the player sees nothing. Check exposure, hemisphere light and fog together.
- The moon is small, far away, yellowish and a little unclear. It has been too big and too sharp before.
- No pure black and no pure colours.
- Environment is created after terrain: `SceneAoPass` calls `getGround()` in its constructor. `ctx.time` must be set before anything else reads it.
- `createEnvironment` patches `THREE.ShaderChunk.fog_fragment` for all materials. Materials compiled before it would not get the clear air nearby.
- `fog.color`, the background, the sky and the night dome share one `Color` object. Change it in place, never replace it.
- Do not add or remove lights during play. A different light count makes three rebuild every shader. Change intensity instead.
- `updateLighting` runs every frame without allocating. Keep colour keyframes as module constants and use `copy` and `lerp`.
- `patchSkyForFog` silently leaves the sky unpatched if a three upgrade changes the shader text. Check the horizon after upgrading.
- The fog density is also read by the `fogNear` patch, between `fogHorror` and `fogThick`, to pull the fog closer in a fog bank.
- The scene pass redraws shadows every other frame. Offscreen renders (clouds, water mirror) switch `shadowMap.autoUpdate` off and restore it.
- `setScale` renders into a corner of the same target. Do not replace it with a resize, which hitches.
- The main loop passes `dt` 0 while paused; `render` uses this to pause the sound.
- `scene-ao.ts` reads depth only, so custom vertex shaders need no extra work there.

## Tuning

- Almost all of the look: `ENV_TUNING` and the colour keyframes above and below it in `src/features/sky/environment.ts`.
- Sun and moon paths: `E0`, `EP`, `E1`, `NIGHT_DEPTH`, `MOON_PEAK` in `time-of-day.ts`. The rise of `horror` is in `evaluate`.
- Moon size and colour: `MOON_R_*`, `MOON_GROUND_*`, `MOON_GLOW_*` in `skyfx.ts`. The moon picture is `public/assets/textures/moon/disc.webp`, baked by `tools/sky/bake_moon.py`.
- Clouds: `PERIOD`, `GRID`, `WIND` in `clouds.ts`.
- Ambient occlusion: `AO_TUNING` in `scene-ao.ts`. `?noao` in the URL turns it off.
- Grade: `GradeShader` in `post.ts`.
- Background sounds: `beds` and `callers` in `ambience.ts`.
- Lightning shape: `updateStorm` in `storm.ts`.

## Checking a change

- `./game play moon <prefix> <u> '{"name":[x,z,yaw,pitch]}'`: pictures of the night sky at point `u` (0 to 1) of the night, one for each named view.
- For day, dusk and dawn use `./game shot --phase day|dusk|night|dawn` with `--at` and `--look`. It also reports the frame rate and errors.

<!-- structure:code-map:start (generated from feature.yaml) -->

## Where the code is

- **Code:** `src/features/sky/`
- **Assets:** `public/assets/textures/moon`
- **Made by:** `tools/sky`
- **Play-tests:** `./game play moon`

**Other features may import:** `src/features/sky/environment.ts`, `src/features/sky/storm.ts`.

**Uses:** [Audio](../audio/README.md), [Ground](../ground/README.md), [Horror](../horror/README.md).

**Used by:** [Horror](../horror/README.md).

<!-- structure:code-map:end -->
