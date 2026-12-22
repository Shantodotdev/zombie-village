# Physics

Rigid bodies (Rapier): the falling dead, severed parts, arrows that glance off, and barrels, crates, buckets and baskets that roll and float.

## How it works

- **World.** `createPhysics` (`src/features/physics/physics.ts`) builds the static world once: a height field of the terrain, boxes for bridge decks, and a shape for each collider then in `ctx.collision`. It publishes `ctx.physics`.
- **Props.** The village pushes loose objects into `movables` (`src/features/physics/movables.ts`). Physics gives each a body from `MOVABLE`, removes its `holder` collider, settles all of them before the first frame, then writes poses into the instanced meshes while they are awake.
- **Walking into things.** Movement of the player and the dead is not Rapier's. They call `shove`, which pushes loose props and pushes the walker back.
- **Step.** `update` runs one or two substeps: buoyancy and river current (`float`) for everything awake, ragdoll `muscles`, then `world.step`. Afterwards props splash and knock, and ragdolls `settle`.
- **Made on demand.** `ragdoll`, `loosePart` (a severed limb or head), `looseArrow` and `rayProp` (arrows and knife against props).
- **Ragdolls.** `buildRagdollRig` (`src/features/physics/ragdoll.ts`) measures a character in its bind pose. `Ragdoll.start` takes over the current pose, `muscles` holds it briefly and folds the knees, `apply` writes it back to the bones, `dispose` removes the bodies.

## Rules that must hold

- Physics loads after village, bridge and mill (`src/main.ts`). Colliders and movables added later do not exist for it.
- `ctx.physics` is missing if the engine fails to load. Every user must cope.
- Remove loose parts and arrows with `physics.remove`, not `world.removeRigidBody`: the float sets must forget them. Ragdolls leave through their own `dispose`.
- Collision groups (`src/features/physics/groups.ts`) are deliberate. Limbs hit only the world and props, trunks also pile on each other, door wreckage meets only the ground and other wreckage so it can fly into the house.
- The order of `PARTS` in `ragdoll.ts` matters: the first two are the trunk collision group, `bodies[1]` gives the thud, `bodies[8]` and `bodies[10]` are read as the calves.
- Ragdoll shapes and joint axes are written in the character frame of the MakeHuman game rig. `buildRagdollRig` returns null for any other skeleton, and the owner of the body must have a fallback.
- A lost limb keeps its body and joint with a tiny mass and no collider. Do not leave the joint chain broken.
- A sleeping ragdoll is skipped. Whoever uses it reads `asleep` and takes it away; `Ragdoll.hit` clears `asleep`.
- Per-frame loops skip sleeping bodies before doing any work on them. Keep it so.
- The bounding spheres of movable meshes are widened at start because props wander. Keep that if you add movables.
- Physics has to stay within the frame budget of `docs/GAME.md` (60 frames a second): leave resting bodies asleep.

## Tuning

- Mass, shape, friction, bounce and floating density of props: `MOVABLE` in `movables.ts`.
- Ragdoll masses, grip and joint limits: `PARTS` and `CONE` in `ragdoll.ts`; muscle tone: `CALM`, `STIFF`, `GO_LIMP`; time before sleep: `Ragdoll.settle`.
- Damping and materials of severed parts and loose arrows: `loosePart` and `looseArrow` in `physics.ts`.
- How hard a death throws the body: `goLimp` in `src/features/zombies/zombie.ts`.

## Checking a change

- `./game play hits`: real arrows and the knife take parts off, which exercises ragdolls and loose parts. Look at the pictures it saves.
- No listed play-test covers props being pushed or floating. Use `./game shot` to look at a place, or try it by hand.

<!-- structure:code-map:start (generated from feature.yaml) -->

## Where the code is

- **Code:** `src/features/physics/`
- **Play-tests:** `./game play hits`

**Other features may import:** `src/features/physics/groups.ts`, `src/features/physics/movables.ts`, `src/features/physics/physics.ts`, `src/features/physics/ragdoll.ts`.

**Uses:** [Fire, smoke and impacts](../effects/README.md), [Ground](../ground/README.md), [Player](../player/README.md).

**Used by:** [Village](../village/README.md), [Villagers](../villagers/README.md), [Zombies](../zombies/README.md).

<!-- structure:code-map:end -->
