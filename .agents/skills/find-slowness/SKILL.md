---
name: find-slowness
description: Find out why the game is slow, stutters or uses more and more memory, and fix it without a worse picture. Use when the owner reports lag or a low frame rate, or after a change that may cost speed.
---

# Find slowness

Read `docs/guides/performance.md` first: it says what was tried and what is off limits.

1. **Reproduce it as reported**: the same time of night, place and number of zombies. Late-night slowness does not show in a fresh scene; use `./game play bodies 180`, or a whole night with `./game play night` in the background.
2. **Is it the graphics card or the processor?** Run the same scene in a very small window. Faster: pixels, shadows, transparent layers. Not faster: draw calls, animation, scripts.
3. **Halve the scene until the cost is found.** Hide one group of things at a time and measure for ten seconds each. Check that each frame is counted once and that what you hid is really gone. A wrong measurement sends you the wrong way for hours.
4. A single long frame is a stall: a shader compiled or a picture uploaded during play. Look for what first appears at that moment, and add it to `ctx.warm`.
5. Memory that climbs in `renderer.info.memory` is something nobody disposes of.
6. Fix the cause, measure the same scene again right away on a quiet computer, and compare pictures from before and after: `./game play views before`, then `after`.

Report both numbers, how they were measured, and what else was running. Fewer zombies, thinner grass or a lower resolution are not fixes.
