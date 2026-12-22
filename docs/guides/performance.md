# Performance

The goal is 60 frames a second at 1080p on an AMD RX 6600, through the whole night, without a visible loss.

## Measure first

- `?debug` shows frame rate, draw calls and triangles.
- `./game play perf`: uncapped frame rate at night with 0, 15 and 35 zombies.
- `./game play bodies 180`: what bodies cost at the end of a night.
- `./game play night`: a whole night; the last third is the hard part.
- `[quality] resolution …%` in the console: `src/core/quality-guard.ts` lowers the resolution a little when the graphics card cannot keep up. It does not do so when the scripts are what is slow.

Find out which side is slow before changing anything. If the frame rate rises in a tiny window, it is the graphics card (pixels, shadows, transparent layers). If not, it is the processor (draw calls, animation, scripts). Change one thing, and measure again on a computer that does nothing else.

A test that counts wrongly is worse than none: check that a measuring loop counts each frame once, and that what it switches off is really gone.

## What has worked here

- **Bodies lying still are drawn together** (`src/features/zombies/heap.ts`), and more simply from afar (`src/features/zombies/coarse.ts`, prepared in a worker). By the end of a night there are close to two hundred, and each alone costs several draw calls.
- **Everything is drawn once behind the loading screen** (`src/core/warmup.ts`), so that no shader is compiled during play.
- **Dark lights are skipped** in shaders, not removed (`src/core/draw-tuning.ts`): their number is built into every shader.
- **Pictures are compressed on the graphics card** while loading (`src/core/texture-press.ts`), which saves memory and time.
- Repeated things are instanced, and small or far things throw no shadow.

## Do not

- lower the resolution, the density of the grass or the number of zombies to win frames: the first two are seen, the third makes the game easier;
- make objects inside `update`: collecting them stalls the game now and then;
- hide a stall behind a fade.
