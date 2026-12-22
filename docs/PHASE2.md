# Phase 2: villagers to protect

Status: the first version is built (villagers, bell, raids, doors, fletcher, healer). "Later" below is still open.

Core idea: the player protects the villagers. The number left alive is the real score.

## Build first

1. Five or six named villagers with simple day routines: cows, well, chopping wood, garden, picnic tables.
2. A dusk bell: everyone runs home, locks up and lights lanterns. Stragglers can be escorted.
3. Zombies hear villagers and attack house doors, which can break. Villagers can die for good.
4. Two useful jobs: a fletcher (makes arrows) and a healer (restores health). If they die, that help is gone.

At dawn the survivors come out.

## Later, not in the first version

Conversations, trading, infection, dead villagers returning as recognisable zombies, small requests,
blacksmith and carpenter, villagers who fight.

## Reuse

- MakeHuman pipeline in `tools/zombies`, without the zombie look.
- Flow-field navigation (`src/zombies/navfield.ts`), which today leads only to the player.
- Ragdolls (`src/physics/ragdoll.ts`).

## New work

Routines, breakable doors, calm animations.
