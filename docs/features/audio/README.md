# Audio

The sound engine of the game: recordings and synthesised sounds placed in space for headphones, the player's volume setting, the strange sounds of the night and the rising tension.

## How it works

- **One context** (`src/features/audio/engine.ts`): `startAudio` runs on the first click or key press, `useContext` builds the mixer (effects, ambience, echo, master, limiter, soft clip, volume) and `loadBank` fetches the files. Before that, every call does nothing and returns false.
- **Playing** (`play`): picks a random take of a `SoundName`, varies its speed, dulls it by distance and when behind the listener, places it with a panner (HRTF when near) and sends some to the echo. At most `MAX_VOICES` at once; a full mixer drops or steals by `rank` plus loudness.
- **The listener**: `moveEar` copies the camera pose into `ear`. It is called each frame by the zombie audio (`ZombieAudio.update`, `src/features/zombies/audio.ts`).
- **The bank** (`bank.ts`): `BANK` lists takes, gain, variation and rank per sound. Files are in `public/assets/sounds`.
- **Dread** (`dread.ts`): zombies call `sense` or `alarm`, horror calls `shudder`, ambience calls `setUnease`, `nightfall` and `updateDread` each frame. It drives a low synthesised bed and, at low health, a heartbeat. `dread.level` also quietens some ambient sounds.
- **Night sounds** (`night-sounds.ts`): one function per event (far scream, knocks, whisper, thunder and so on). The horror feature decides when.
- **Volume** (`volume.ts`): level and mute, kept in `localStorage`; the menu calls `setVolume`.
- **Callers elsewhere**: most game code goes through `sfx` in `src/features/player/audio.ts`, which falls back to synthesis when a recording is missing.

## Rules that must hold

- Made for headphones: steps come from where the feet are. Decided by the owner. Give a placed sound its real position.
- Zombies are soft and heard only when near: decided by the owner. `REACH` and the gains in `src/features/zombies/audio.ts` enforce it through `within`.
- The volume can be changed and muted: decided by the owner. New sound paths must go through `mixer()` or `play`, never straight to `ctx.destination`, or the volume knob misses them.
- Fear comes from fog, sound, failing lamps and the unexpected, not from loud noises: decided by the owner.
- Browsers only allow audio after a gesture. Use `liveContext()` and handle null.
- Callers that already lowered `gain` with distance must pass `scaled: true`, or it is lowered twice.
- `moveEar` must not allocate; it runs every frame.
- Making noise buffers takes milliseconds: `readyNightSounds` does it ahead of time. Do not build buffers when a sound is due.
- Sounds built by hand (panners, sources) should disconnect in `onended`.
- `useContext` also takes an `OfflineAudioContext`: the play-tests measure through it, so keep the mixer free of calls that only an `AudioContext` has.
- Only free recordings whose licence allows it, listed in `public/assets/sounds/CREDITS.md`: decided by the owner.
- A file named in `BANK` with `takes: 0` is `<name>.ogg`, otherwise `<name>1.ogg` upward. A wrong count fails silently apart from one warning.

## Tuning

- `BANK` in `src/features/audio/bank.ts`: mix level and variation of each recording.
- `MASTER`, `MAX_VOICES`, `airCutoff` and the limiter values in `engine.ts`.
- `updateDread` and `build` in `dread.ts`: how fast tension rises and what it sounds like.
- `REACH` in `src/features/zombies/audio.ts`; `VOICES` in `src/features/player/audio.ts`.
- `tools/sound/steps.py` builds the player's footsteps; `tools/sound/weird.py` builds the `croak`, `shriek`, `bones` and `slap` files.

## Checking a change

- `./game play volume`: the slider, mute and `M`, and that they are remembered.
- `./game play loudness`: how loud the dead are by distance, next to your own steps.
- `./game play ears`: which ear hears a step, from where, and through a wall.

<!-- structure:code-map:start (generated from feature.yaml) -->

## Where the code is

- **Code:** `src/features/audio/`
- **Assets:** `public/assets/sounds`
- **Made by:** `tools/sound`
- **Play-tests:** `./game play volume`, `./game play loudness`, `./game play ears`

**Other features may import:** `src/features/audio/bank.ts`, `src/features/audio/dread.ts`, `src/features/audio/engine.ts`, `src/features/audio/night-sounds.ts`, `src/features/audio/volume.ts`.

**Used by:** [Horror](../horror/README.md), [HUD, menus and map](../hud/README.md), [Player](../player/README.md), [River, pond, bridge and mill](../river/README.md), [Sky and light](../sky/README.md), [Zombies](../zombies/README.md).

<!-- structure:code-map:end -->
