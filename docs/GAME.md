# The game, and what its owner wants from it

A realistic first-person survival game in the browser. A small farming village lies between fields, woods and a river. By day seven villagers work there; at night the dead come. **How many villagers are alive at dawn is the score.** [README.md](../README.md) tells a player how it goes; this page is for whoever changes it.

Every line under "Decided" was asked for by the owner, most of them after playing. Do not undo one because a change would be simpler without it. If a request contradicts one, the request wins: change the line here in the same commit.

## What it should feel like

- **Real.** Real scale (metres), physically based materials, no pure black, no pure colours, nothing that visibly repeats.
- **Frightening, and worse as the night goes on.** Fear comes from fog, sound, failing lamps and the unexpected, not from loud noises.
- **A game, not a web page.** No cards, pills, default fonts or dashboard layouts in the HUD, map and menus. They look painted, carved or written.
- **Smooth.** 60 frames a second at 1080p on an AMD RX 6600, and never a crash. Solve slowness without making the picture worse ([performance](guides/performance.md)).

## Decided

**Difficulty**

- Never make the game easier, not even as a side effect of a fix.
- The map shows homes in danger. It never shows the dead.
- Stepping into the flames of a burning zombie hurts, even once it has fallen.

**Day and night**

- Day 3 minutes, night 12 minutes. The night grows darker, and about half of the lamps go out, but it is never so dark that the player sees nothing.
- The moon is small, far away, yellowish and a little unclear. Late in a bad night it turns red.
- Once the night fog has come it does not lift before dawn; it only grows denser.

**The dead**

- Walkers and runners attack homes, villagers and the player. **Only crawlers** want nobody but the player. One that crawls because it lost a leg counts as a crawler.
- Crawlers are possessed women on hands and feet, some bent over backwards, as in horror films. They are not soldiers crawling. They are always dressed.
- Deaths are brutal: blood, and heads and limbs that come off where they were hit. The same goes for villagers who are caught.
- Their blows are heavy. The knife is weak: a last resort, not a way to fight.
- Bodies stay all night, with the arrows in them. Only the morning sun burns them away.
- Burning bodies smoke, at night too.

**The figures in the fog**

- They appear only in thick fog at night, far out in the fields, never near the houses.
- They keep coming all night, whether or not there is a fight.
- They tower over people and are almost human in shape, but part monster. Mostly they stand; now and then they walk, slowly. They do nothing, are gone before long, and nobody is there when the player arrives.

**Villagers**

- When a door gives way, everybody inside runs, and the dead chase them.
- Animals walk around freely outside, and people, animals and the player bump into each other.
- The dog stays with the player at night and barks towards any of the dead nearby. By day it lives its own life and only tags along now and then.
- One of the seven is called Owalis.

**Weapons**

- Holding right click draws the bow, letting go lowers it, and left click shoots. There is no separate key for unloading.
- Arrows damage house doors. A fire arrow sets one alight, which does drastic damage.
- Fire looks real: a body of flame, not a glow of light, and not harsh either.
- Arrows stay in what they hit and are easy to see there. One never hangs in the air when its target moves or breaks.
- Picking up an arrow makes a sound.

**The river**

- A real river: wide, deep and strong enough to carry the player away.

**Sound**

- Made for headphones: steps come from where the feet are.
- Zombies are soft, and are heard only when they are near.
- The volume can be changed and muted.

**Models**

- Every model has a Blender file in the repository, so that it can be edited later ([how](guides/models-and-pictures.md)).
- Only free assets whose licence allows it, listed in the CREDITS files.

## Not built yet

Ideas that were set aside, not promises: conversations, trading, infection, dead villagers who come back as recognisable zombies, small requests, a blacksmith and a carpenter, villagers who fight.
