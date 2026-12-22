# Zombies

The dead that come at night: walkers, runners and possessed women on hands and feet. This feature owns their waves, behaviour, wounds, burning, voices and the bodies they leave.

## How it works

- **The system.** `createZombies` (`src/features/zombies/zombies.ts`) loads the models, keeps one pool of `Zombie` objects per template, starts waves (`startWave`), spawns from a queue (`processQueue`), and each frame updates every active zombie, the bodies, blood and ears. `Shared` (`src/features/zombies/zombie.ts`) is what all zombies see: senses, nav field, gore services.
- **One zombie.** States are in `S` (`zombie.ts`). `update` runs timers, `think` (every few tenths of a second: notice the player, pick prey or goal), steering, movement and animation. `init` readies a pooled one; `release` returns it.
- **Targets.** No `prey` means the player. A `Prey` (`src/features/zombies/prey.ts`) is a villager, a door or a carcass; villagers supply them through `ctx.villagers.preyNear` and `raidTarget`.
- **Paths.** `NavField` (`src/features/zombies/navfield.ts`) is a flow field to the player on a grid, rebuilt a slice per frame. `flowTo` gives cached fields to fixed places.
- **Level of detail.** Far or unseen zombies update every few frames (`TUNE.lod`). `distToCam` also switches off severing, ragdolls, footsteps, twitching and pushing of props at a distance.
- **Models.** `loadModelSet` (`src/features/zombies/models.ts`) uses a Mixamo set if its manifest exists, else the human set plus `possessed`, else simple characters. A `Template` carries clips, hit capsules, ragdoll rig and `Anatomy`. The crawling clips of the possessed are computed in `weirdClips` (`weird.ts`).
- **Wounds.** `takeHit` asks `whatGives`; `sever` calls `Limbs.tear` (`limbs.ts`), which flings the part as a `Husk` and swaps in shapes that `Anatomy` (`anatomy.ts`) caches per combination of cuts.
- **Death.** `die` calls `goLimp` (a ragdoll from physics) or plays a death clip. Once still, `layDown` turns the pose into plain meshes (`petrify`, a `Husk`) and frees the pooled zombie.
- **Bodies.** `Remains` (`remains.ts`) holds husks: fewer triangles with distance (`coarse.ts`, in a worker), still ones merged per material (`heap.ts`), burned away when the sun is up.
- **Fire.** `ignite` starts `Ablaze` (`ablaze.ts`): flames on bones, charring, flailing. It spreads by touch, ends on the knees, and water puts it out.

## Rules that must hold

- Never make the game easier, not even as a side effect of a fix (`docs/GAME.md`).
- Only crawlers want nobody but the player. `roam`, `hunt`, the `preyNear` check in `think` and `startWave` each enforce it; keep all of them. A walker or runner that loses a leg becomes a crawler (`dropDown`).
- The possessed are always dressed, on hands and feet or bent over backwards. They are not crawling soldiers (`docs/GAME.md`).
- The dead are soft and heard only when near. Each sound has a distance in `REACH` (`audio.ts`).
- Bodies stay all night with their arrows; only the morning sun burns them. `layDown` and `sever` move every non-bone, non-hit-proxy child of the bones onto the husk and set `userData.rests`. Anything else you attach to a bone goes with them.
- `init` must reset every field and mesh change, because bodies are reused (`mend`, `comb`, `drape`, `blaze.reset`, `dropDoll`).
- Template geometry and materials are shared. Never edit them in place; make copies as `Ablaze.blacken` and `Husk.coat` do. `Husk.dispose` detaches `uv` and the index first because the living use them too.
- A new material or shader variant must be added to the warm-up in `createZombies`, or it compiles during play.
- Additions on top of the animation (flinch, head tic, flailing arms) are undone before `mixer.update`: it rewrites a bone only when its value changes.
- `goLimp` copies the pose before stopping the mixer, which would reset the bones. `dropDoll` restores them before reuse.
- In `zombies.ts`, `Still.touch()` comes before a zombie is changed and `settle()` after. Skipping it leaves stale matrices.
- Bone names (`spine_02`, `pelvis`, `hand_l` and so on) and mesh names containing `cloth`, `hair` or `skin` are relied on by anatomy, ragdoll, fire and materials. The `_root` bones in `possessed.ts` must match `tools/possessed/common.py`.
- `ctx.physics` can be missing; keep the clip fallbacks.
- `createZombies` sets `ctx.nav` and `ctx.gore`, which villagers use, so it loads before them (`src/main.ts`).
- `update` avoids allocating by using module scratch vectors. Keep it so.
- Laying bodies down and merging them is limited per frame (`sh.layable`, `room` in `Remains.update`) to avoid stutter.

## Tuning

- Health, speed, damage, reach and cooldown per kind: `ZOMBIE_KINDS` in `src/core/config.ts`.
- Senses, waves, raids, possessed movement, feeding, fire, severing chances, dawn, level of detail: `TUNE` in `src/features/zombies/tuning.ts`.
- Cuts and wound sizes: `CUTS` in `anatomy.ts`. Body cap, sun burn time, distances: `MAX`, `BURN`, `STEPS`, `REACH` in `remains.ts`.
- Sound distances: `REACH` in `audio.ts`.

## Checking a change

Run as `./game play <name>`.

- `bent`: crawlers come for you at night on all fours.
- `possessed`: the woman killed, beheaded, armless, legless and burning.
- `raid`: the dead beat on a home and a door gives way.
- `hits`: real arrows and the knife take parts off.
- `wounds <cuts> <prefix> [night]`: wounds from close by.
- `fire-arrow`: an arrow lit at the fire sets the dead alight.
- `corpses [count]`: many bodies lie until the sun burns them; reports frame rate.
- `bodies [count]`: what many bodies cost, drawn together and alone.
- `pieces`: every piece a body can come apart into can be simplified.

With `?debug`, F7, F8 and F9 spawn a walker, runner or crawler.

<!-- structure:code-map:start (generated from feature.yaml) -->

## Where the code is

- **Code:** `src/features/zombies/`
- **Assets:** `public/assets/zombies`
- **Made by:** `tools/zombies`, `tools/possessed`
- **Play-tests:** `./game play bent`, `./game play raid`, `./game play hits`, `./game play wounds`, `./game play possessed`, `./game play corpses`, `./game play bodies`, `./game play pieces`, `./game play fire-arrow`

**Other features may import:** `src/features/zombies/anatomy.ts`, `src/features/zombies/borrow.ts`, `src/features/zombies/flesh.ts`, `src/features/zombies/limbs.ts`, `src/features/zombies/navfield.ts`, `src/features/zombies/prey.ts`, `src/features/zombies/remains.ts`, `src/features/zombies/tuning.ts`, `src/features/zombies/zombie.ts`, `src/features/zombies/zombies.ts`.

**Uses:** [Audio](../audio/README.md), [Fire, smoke and impacts](../effects/README.md), [Ground](../ground/README.md), [Physics](../physics/README.md), [Player](../player/README.md).

**Used by:** [Villagers](../villagers/README.md).

**Big files (search them, don't read them whole):**

- `src/features/zombies/zombie.ts`: One zombie, class Zombie: search init, takeHit, whatGives, sever, ignite, die, goLimp, hunt, think, update, pickAnim, layDown; states in S
- `src/features/zombies/anatomy.ts`: Where bodies come apart: search CUTS, class Anatomy (body, part, flesh, bareBone) and petrify (skinned pose to plain mesh)

<!-- structure:code-map:end -->
