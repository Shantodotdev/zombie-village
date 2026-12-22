---
name: playtest
description: See, measure or prove a change in the running game. Use after any change a player can see, hear or feel, when asked for a picture of something in the game, or to reproduce something the owner saw.
---

# Play-test a change

1. `./game shot` for how something looks. Choose the place from `src/features/ground/layout.ts`, stand where the player would, and use `--phase night` as well as day:

   ```bash
   ./game shot --at 2,14 --look 0.6,-0.1 --phase night --spawn walker,crawler --wait 3 --name dead-near
   ```

   Yaw 0 looks north (-Z); to look at a point, `yaw = atan2(-(x - atX), -(z - atZ))`.

2. **Open the picture** (`.sandbox/shots/<name>.jpg`) and judge it hard, against `docs/GAME.md`: would the owner be happy? Look again from close by. If the game draws the thing but it cannot be made out, it is not done.
3. For behaviour run what the feature's README names under "Checking a change". `./game play` lists all play-tests. Read the numbers they print and open their pictures: ending well only means that the page reported no error.
4. If none shows what you changed, write one (`docs/guides/playtesting.md`) and list it in the feature's `feature.yaml`.
5. Sounds cannot be judged by a bot. Measure with `./game play loudness` and `./game play ears`, and say that a person has to listen.

- Never more than two browsers at a time; `lib.mjs` sees to it. Do not start Chrome yourself.
- A night in real time (`./game play night`) takes 13 minutes: run it in the background, and only after changes to zombies, bodies, lights, pools or the main loop.
- Send the owner the pictures that show the result, not all of them. The possessed women are shown dressed, always.
