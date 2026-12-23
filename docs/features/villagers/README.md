# Villagers

Seven people who work in and around the village by day and must be kept alive through the night. How many are alive at dawn is the score.

## How it works

- **Roster** (`src/features/villagers/roster.ts`): `PEOPLE` holds each person's job, home (index in `HOUSES`), voice, speeds and `Spot`s: `day` (cycled), `far` (where they stray to) and Owalis's `evening` lamp round. `settle` moves a spot off whatever it landed on. Owalis has the id `iris`.
- **One person** (`src/features/villagers/villager.ts`): class `Villager` is a state machine (`State`), driven by `update`. The main paths are `inside` → `exit` → `walk` → `busy`, then `home` or `flee` → `enter` → `inside`. The others are `wait` (out after the bell), `follow` (behind the player), `panic` (no home left), `caught` and `dead`. Numbers are in `LIFE`.
- **The manager** (`src/features/villagers/villagers.ts`): `createVillagers` owns the day. It rings the evening bell (`ring`), picks a straggler (`pickStray`), mends doors and sends people out at dawn (`onPhase`), offers the `E` actions (`offer`, `interact`) and sends `villagers-changed` to the HUD (`news`). A `Villager` asks it for things through the `World` interface (`threat`, `refuge`, `hideout`, `siege`, `mourn`, `tended`, `died`).
- **As targets**: a `Villager` and a `DoorPrey` both implement `Prey` (`src/features/zombies/prey.ts`). Zombies find them through `preyNear` and `raidTarget`. A blow on a `DoorPrey` damages the door. Once it is down, `next` hands the zombie whoever ran out.
- **Door broken**: the manager calls `breakOut` on everybody inside, staggered. `bolt` and `barge` take them through the doorway, shoving zombies aside.
- **Caught and killed**: a fatal blow in the open calls `seize`. `struggle` frees the person if the zombies near them are gone in time, otherwise `die` runs. Limbs come off (`tear`), the body becomes a ragdoll, and `gnaw` lets the dead feed on it.
- **Morning**: `bury` removes a body and `Graveyard` (`src/features/villagers/graves.ts`) adds a grave with the name.
- **Bodies** (`src/features/villagers/models.ts`): `loadBody` loads a model and its textures, `FALLBACK` covers missing clips, `FIT` holds walk and run ground speed and how a tool sits in the hand.
- **Owalis** (`src/features/villagers/iris.ts`): her hair and skin shaders, the things she carries (`irisTools`, `carry`) and the lantern light on her (`lampLight`).
- **Owalis's face** (`tools/villagers/`): `iris_paint.py` paints her skin and eyes, with the lashes on the cloth texture. `iris_glb.py` finishes the face after baking and sets the resting position of the lids and lashes together. Check both the blink and the smile after a change.
  A fresh run of `iris.py` can move the UV islands. Use the mesh and textures from the same bake, or match the bake to the existing mesh's UVs before repainting.

## Rules that must hold

- There are seven villagers and one is called Owalis: decided by the owner.
- When a door gives way, everybody inside runs and the dead chase them: decided by the owner.
- A caught villager dies as brutally as anyone, with blood and limbs coming off: decided by the owner.
- Never make the game easier, also not as a side effect of a fix (health, speeds, `RULE` shares, reaction times).
- `createVillagers` throws without `ctx.doors` and `ctx.nav`, so `src/main.ts` loads it after the doors and the zombies.
- All walking routes (`nav.flowTo`) are computed at creation. Keep new destinations in `day`, `far`, `evening` or a door step, so no route is first built in the middle of a fight. `goTo` rounds cow positions to a coarse grid for the same reason.
- `rehearse` feeds `ctx.warm`, so that the first dismemberment does not stall the game. Keep new gore parts in it.
- `reset` restores the bone rest pose, mixer, ragdoll, scraps and wounds. State added to `Villager` must be reset there, or it survives a restart.
- `unlook` must run before `mixer.update`, and `look` after it. Otherwise the head turn adds up frame by frame.
- Villagers register in `ctx.crowd`. `firm` returns 0 when they are not in the open, or people indoors would block the player.
- The threat test is `"prey" in d` over `ctx.damageables`. A new damageable without `prey` does not frighten anybody.
- Doors never block walking by themselves. The house collider does, and `exit` and `enter` move a person through the opening by interpolation.
- Far villagers are animated less often and cast no shadow (`update`). Keep this: it is part of the frame budget.
- Skinned meshes have `frustumCulled = false` because their bounds are unreliable.
- `news` sends only when some state changes. The HUD and map depend on the `HudState` values in `src/core/events.ts`.

## Tuning

- `LIFE` in `src/features/villagers/villager.ts`: health, fear distance, running and breath, the struggle, knocking at a door.
- `RULE` in `src/features/villagers/villagers.ts`: bell time, when the straggler leaves, door damage shares, mending, gifts.
- `PEOPLE` in `src/features/villagers/roster.ts`: speeds, spots, Owalis's lines.
- `TUNE.villagerRange`, `homeRange`, `homeChance` in `src/features/zombies/tuning.ts`: when the dead notice people and homes.
- `FIT` in `src/features/villagers/models.ts`: measured per model, redo it when a body changes.

## Checking a change

- `./game play escort`: Tomas gives arrows, a late villager is led home.
- `./game play caught`: someone is caught and eaten, or saved.
- `./game play dawn`: villagers come out and doors are mended.
- `./game play home`: everybody finds the way home around the animals at the bell.
- `./game play owalis`: Owalis strays and is led home, or tends the lamps.
- `./game play portraits`: pictures of the villagers where they work.
- `./game play portraits iris` shows Owalis from 1.6 metres and in close-up by day and by lantern light.
- `./game play burst`: a door goes down and those inside run.

<!-- structure:code-map:start (generated from feature.yaml) -->

## Where the code is

- **Code:** `src/features/villagers/`
- **Assets:** `public/assets/villagers`
- **Made by:** `tools/villagers`
- **Play-tests:** `./game play escort`, `./game play caught`, `./game play dawn`, `./game play home`, `./game play owalis`, `./game play portraits`, `./game play burst`

**Other features may import:** `src/features/villagers/roster.ts`, `src/features/villagers/villagers.ts`.

**Uses:** [Animals](../animals/README.md), [Fire, smoke and impacts](../effects/README.md), [Ground](../ground/README.md), [Physics](../physics/README.md), [Player](../player/README.md), [Village](../village/README.md), [Zombies](../zombies/README.md).

**Used by:** [HUD, menus and map](../hud/README.md).

**Big files (search them, don't read them whole):**

- `src/features/villagers/villager.ts`: One person: states, walking, fleeing, being caught and killed, animation, head turn. Search LIFE, update, walk, runHome, seize, die, work, look.
- `src/features/villagers/villagers.ts`: The manager: day and night rules, doors as prey, gifts and mending, HUD news. Search RULE, DoorPrey, createVillagers, onPhase, ring, offer, interact, news, preyNear.

<!-- structure:code-map:end -->
