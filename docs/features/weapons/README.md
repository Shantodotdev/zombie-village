# Bow and knife

The player's bow and knife, and the hands that hold them. It also owns every arrow in the world: flight, what it hits, how it stays there and how it is picked up.

## How it works

- `createWeapons` in `src/features/weapons/weapons.ts` is the only system. It reads mouse, wheel and keys, owns the quiver count, the fire arrows, the weapon switch and the camera field of view, and drives the bow, the knife and the arrows each frame.
- The bow is a small state machine (`ready`, `draw`, `recover`) in `createBow().update` in `src/features/weapons/bow.ts`. `pose` then places bow, string and arms. The limbs bend in a vertex shader (`bendLimbs`).
- A loosed arrow goes through `Bow.loose`, then `shoot` in `weapons.ts` (speed and aim error), then `createArrows().shoot` in `src/features/weapons/arrows.ts`.
- `fly` in `arrows.ts` moves an arrow in sub-steps and tests four things on each: `ctx.damageables`, static solids (`SolidIndex`), loose objects (`ctx.physics.rayProp`) and the ground. The nearest wins and goes to `resolveHit`.
- An arrow then sticks (`stick`), glances off into a physics body (`bounce`) or goes into a body. In a body its node is attached to a bone (`holder.attach`). `rest` and `followBody` carry it afterwards.
- How a surface takes an arrow is read from object and material names (`surfaceOf`, the `HARD` pattern).
- `src/features/weapons/arrow-view.ts` draws all arrows as two instanced meshes (near and far), plus marks, shadows, trails and puffs. `draw` runs from `ctx.beforeRender`, after the bones have moved.
- The knife plays key-pose tracks from `src/features/weapons/knife-moves.ts`. `advance` in `src/features/weapons/knife.ts` stops exactly on the move's `contact` time, calls `strike` and then `react`.
- `src/features/weapons/arms.ts` places rigged arms by the pose of the fist, within wrist limits.
- `SolidIndex` in `src/features/weapons/solids.ts` buckets `ctx.solidMeshes` into a grid. It is built once at load (`warm`) and rebuilt when the list length changes or every few seconds.

## Rules that must hold

- Holding right click draws, letting go lowers, left click shoots. There is no unload key. The owner decided this.
- A shot counts even if the right button is let go in the same instant (`eager` in `bow.ts`). Without that, quick shots are lost.
- Arrows stay in what they hit and are easy to see. Keep the minimum on-screen width in the arrow shader (`VERT` in `arrow-view.ts`), or distant arrows vanish.
- An arrow must never hang in the air. It is attached to the limb bone, not the body root, before `takeHit` moves the body. Doors report lost wood with `solid-gone`, and the arrow falls. Zombie code sets `node.userData.rests` when a limb comes off or a body is laid down.
- Picking up an arrow makes a sound (`sfx.pickup` in the `take` callback).
- `MAX_ARROWS` limits the arrows in the world. Above it the oldest one that is not flying is removed, even from a body.
- The world arrows share vertex attributes and the source texture with the arrow on the string. Only the instance data is their own, so do not edit those buffers.
- Names starting with `litter` on the instanced meshes keep them out of the water mirror.
- The shader `customProgramCacheKey` strings (`bow-flex`, `world-arrow`, `arrow-mark`, `knife-blood`, `arm-skin`) must stay unique per shader variant.
- `solids.ts` replaces `THREE.Mesh.prototype.raycast` for the whole game. `SolidIndex` assumes a static world and skips the terrain mesh (use `terrain.heightAt`).
- `src/features/weapons/arrow-model.ts` and `src/features/weapons/models.ts` both export `ARROW_LEN`, with different values. The game uses the one in `arrow-model.ts`.
- `knife.ts` and `arrows.ts` each have their own `HARD` surface pattern. Check both.
- `fly`, `advance` and `draw` run every frame. They use shared scratch vectors; do not add allocations there, and do not reuse a scratch vector across a call that also writes it.
- Other features rely on `arrows-changed` (HUD, zombies) and `weapon-changed` (HUD). Villagers give arrows with `arrows-given`. `weaponStatus` in `src/features/player/status.ts` carries `weapon`, `drawT`, `drawing` and the `hint` text.

## Tuning

- `BOW` and `KNIFE` in `src/core/config.ts`: draw time, arrow speed, damage, quiver size, reach, cooldown.
- `FIRE_REACH`, `FIRE_ARROWS`, `SWITCH_DOWN`, `SWITCH_UP`, `AIM_FOV` in `weapons.ts`.
- `RECOVER`, `FETCH`, `MAX_PULL`, `HIP` and `aimPose` in `bow.ts`.
- `SURFACE`, `PICKUP_WALK`, `PICKUP_LOOK`, `GLINT_FROM` in `arrows.ts`.
- `MAX_ARROWS`, `LOD_NEAR`, `SHEEN` in `arrow-view.ts`.
- `COMBO`, `THRUST`, `IDLE`, `SPRINT`, `DRAW` in `knife-moves.ts`.

## Checking a change

- `./game play hits`: real arrows and the knife take parts off the dead.
- `./game play fire-arrow`: an arrow lit at the fire sets the dead alight.
- Neither is about picking arrows up, arrows in walls or the look of the hands. Use `./game shot` or play.

<!-- structure:code-map:start (generated from feature.yaml) -->

## Where the code is

- **Code:** `src/features/weapons/`
- **Assets:** `public/assets/models/weapons`, `public/assets/models/arms`
- **Made by:** `tools/weapons`
- **Play-tests:** `./game play hits`, `./game play fire-arrow`

**Other features may import:** `src/features/weapons/weapons.ts`.

**Uses:** [Fire, smoke and impacts](../effects/README.md), [Player](../player/README.md), [Village](../village/README.md).

**Big files (search them, don't read them whole):**

- `src/features/weapons/arrows.ts`: Flight, hits, sticking, bouncing and pickups of loosed arrows; search createArrows, fly, hitDamageable, resolveHit, stick, followBody, pickups, SURFACE
- `src/features/weapons/knife.ts`: Knife view-model, attacks, blade trail and blood; search createKnife, findTarget, strike, react, advance, overlay, bloodyBlade
- `src/features/weapons/arrow-view.ts`: Instanced drawing of arrows, marks, shadows, trails and puffs with their shaders; search createArrowView, VERT, makeMark, puff, draw, SHEEN

<!-- structure:code-map:end -->
