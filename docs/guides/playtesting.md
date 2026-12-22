# Testing the game

Most of what matters here is seen, heard or felt. So the main test is a real browser that plays, and someone who looks at the pictures.

## A picture

```bash
./game shot --at -12,-68 --look 0.4,-0.1 --phase night --name shed
```

`--at` is x,z in metres and `--look` is yaw,pitch in radians: yaw 0 looks north (-Z), positive yaw turns left. `--spawn walker,crawler` brings zombies, `--wait` gives them seconds to act, `--hud` keeps the HUD. The picture is in `.sandbox/shots/`, and the command prints frame rate, draw calls and any error on the page.

Open the picture and ask what a player would say. Look by day **and** by night, from the distance the thing is really seen from, and once from close by. For a change to the look of the world, compare the same fixed views before and after:

```bash
./game play views before night
./game play views after night
```

## Play-tests

`./game play` lists them with what they show and which features they belong to. Each opens the game with `?debug`, puts the player and others in place, presses real keys, takes pictures and prints what it measured. It fails when the page reports an error.

They are written to be looked at, so **a play-test that ends well is not a pass by itself**: read its numbers and open its pictures.

To write one, copy a short one such as `tools/playtest/mend.mjs`:

- The first line is a comment that says what it shows and which arguments it takes; `./game play` prints it.
- `open()` from `lib.mjs` waits for the game. Close the browser in a `finally`.
- `window.__game` is the `GameContext`. The player's position may be set directly, but use keys for what a player does with keys.
- Keep the player alive with `player.health = 100` when dying is not the subject.
- List it under `playtests` in the `feature.yaml` of every feature it exercises.

`lib.mjs` lets two browsers run at a time and makes others wait. Do not go around it: more have frozen the whole computer. It looks for Chrome in the usual places; set `CHROME` to use another. `GAME_URL` tests another address, such as the live site.

## A whole night

`./game play night` plays one night in real time with a bot that fights, and prints speed, load and errors as it goes: 13 minutes. Run it after changes to zombies, bodies, lights, pools or the main loop. Slowness and leaks show only in the last third.

Frame rates count only on a computer that does nothing else. Compare with a run of the old code taken minutes before, never with a number from another day.

## Unit tests

`./game test` takes about a second. The tests sit next to the code as `<file>.test.ts`.

Worth one: arithmetic and rules that break without anybody noticing, such as collisions, the course of the river, merged buffers, and what the `./game` command enforces. Also a decision of the owner that is a number, such as the river being too deep to stand in.

Not worth one: a copy of the constants, anything that needs a pretended Three.js scene to say something about looks, code that a play-test exercises anyway.
