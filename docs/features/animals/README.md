# Animals

Cows, sheep, pigs, a dog, hens, a rooster and ducks live their own day around the village, run from danger and take up room. Crows, pigeons, buzzards, butterflies, fireflies, falling leaves and chimney smoke add life around them.

## How it works

- **Cows** (`createCows`, `src/features/animals/cows.ts`): each has a brain (`think`, `choose`, `State`) that picks where to go and sets wishes; `CowRig` (`cow-rig.ts`) places the hooves and bends the body. The returned `herd` becomes `ctx.herd`, which villagers, the dog and birds read. A villager strokes a cow by setting `hold`.
- **Sheep, pigs, dog** (`createLivestock`, `livestock.ts`): `Pasture` and `Roamer` (`roam.ts`) do steering, fear and separation; `Flock` (`flock.ts`) and `Dog` (`dog.ts`) decide (at night the dog stays with the player by the way they walked, over its own larger `range`; by day it goes its own way; it barks towards the dead); `BeastRig` (`beast-rig.ts`) poses. One rig serves all of them, with proportions in `beasts.ts`.
- **Hens and ducks** (`createPoultry`, `poultry.ts`): `Hen` (`bird-hens.ts`) and `Duck` (`bird-ducks.ts`) decide, `BirdRig` (`bird-rig.ts`) poses, `Flock` in `bird-model.ts` draws each plumage instanced, with the joints in a float texture. `Dangers` (`bird-fear.ts`) is what they flee.
- **Where they may go** (`createGround`, `ground.ts`): `free`, `stopping` (not in crops, at doors or on the square) and `open`.
- **Sky and small life** (`createLife`, `life.ts`): vertex-shader effects from one clock, plus the flocks of `createSkyBirds` (`sky-birds.ts`).
- **Models**: made by `tools/cows` and `tools/animals`; coats are mixed in the shader (`cow-model.ts`, `beast-model.ts`).

## Rules that must hold

- Animals walk around freely outside, and people, animals and the player bump into each other: decided by the owner. Cows, sheep, pigs, the dog and the hens register a body in `ctx.crowd`; a new ground animal must too. Ducks do not.
- `firm` says how little a body gives way. A cow is `Infinity`: others go round it.
- `Crowd` skips the pairs that animals sort out themselves (`SORTED_OUT` in `src/core/crowd.ts`). Change their own separation code when changing how they keep apart.
- The animals cannot be hurt: they are not in `ctx.damageables`. They treat every damageable with `prey` as a zombie.
- `ctx.herd` is set in `src/main.ts` from `createCows`. It may be missing, so readers must check it.
- Far or unseen animals are posed less often and drop their shadows (`pose` in `roam.ts`, the frame loop in `cows.ts` and `poultry.ts`). Keep this for the frame rate.
- Rigs take their sizes from the model's rest pose and its bone names. A changed model must keep them.
- `bird-model.ts` reads extra vertex data (`_skin`, `_open`, `_opennor`) and joint positions written by `tools/animals/birds_build.py`. Change both together.
- Fur and wool are shells in the same mesh, so an animal is one draw call. All birds of a plumage share one mesh. Do not split them into objects.
- Per-frame code reuses module scratch objects (`_dir`, `way`, `scan`, `probe`). Do not allocate in these loops.
- `Pasture.zombie` writes into the object passed in; `away` uses the shared `scan`, so do not hold on to it.

## Tuning

- `T` at the top of `src/features/animals/cows.ts` and `poultry.ts`: speeds, ranges, fear, draw distances.
- `GAIT`, `FLOCK`, `DRIFT` and the start places in `src/features/animals/livestock.ts`.
- `START` in `cows.ts`, `YARDS` and `DUCKS` in `poultry.ts`: where they begin.
- `LOOKS`, `SHAPES`, `SHEEP`, `PIGS`, `DOG` in `src/features/animals/beasts.ts`; `COATS` in `cow-model.ts`.
- `BREEDS` in `sky-birds.ts`.
- `VOICES` in `src/features/player/audio.ts`: how loud each animal calls.

## Checking a change

- `./game play crowd`: nobody walks through people, cows, beasts or birds.
- `./game play home`: villagers find the way home around the animals.
- Looks, gaits and the sky birds have no play-test; use `./game shot`.

<!-- structure:code-map:start (generated from feature.yaml) -->

## Where the code is

- **Code:** `src/features/animals/`
- **Assets:** `public/assets/models/cow.glb`, `public/assets/models/sheep.glb`, `public/assets/models/pig.glb`, `public/assets/models/dog.glb`, `public/assets/models/hen.glb`, `public/assets/models/duck.glb`, `public/assets/models/rooster.glb`
- **Made by:** `tools/animals`, `tools/cows`
- **Play-tests:** `./game play crowd`, `./game play home`

**Other features may import:** `src/features/animals/cows.ts`, `src/features/animals/life.ts`, `src/features/animals/livestock.ts`, `src/features/animals/poultry.ts`.

**Uses:** [Fire, smoke and impacts](../effects/README.md), [Ground](../ground/README.md), [Player](../player/README.md).

**Used by:** [Villagers](../villagers/README.md).

**Big files (search them, don't read them whole):**

- `src/features/animals/beast-rig.ts`: Body of sheep, pigs and dog: planted feet and bone poses. Search BeastRig, stepFeet, bendLeg, update, moveHead, moveSmall.
- `src/features/animals/cow-rig.ts`: Body of one cow: planted hooves and bone poses. Search CowRig, stepFeet, bendLeg, update, moveHead, moveSmall.
- `src/features/animals/bird-rig.ts`: Joints of one hen, rooster or duck. Search BirdRig, update, legs, neck, crow.
- `src/features/animals/cows.ts`: Cow herd: where to go, fear, separation, per-frame loop. Search createCows, newSpot, choose, lookRound, startle, think, move, separate, confine.

<!-- structure:code-map:end -->
