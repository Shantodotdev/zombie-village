# Getting started

You need [Node 24](https://nodejs.org) or newer, and Chrome or Chromium for the play-tests. Blender 5.2 is needed only for models.

```bash
npm ci
./game dev
```

Open <http://127.0.0.1:5173>. The first start takes longest, because the pictures are prepared for your graphics card. After a change **reload the page by hand**: automatic reloading is off, since several play-tests may be using the same server.

`play.sh` is for someone who only wants to play: it installs, starts and opens the browser.

## Useful while working

Add `?debug` to the address. The clock then runs without a click, an overlay shows frame rate, draw calls and time, and these keys work:

| Key         | What it does                     |
| ----------- | -------------------------------- |
| F1 F2 F3 F4 | Jump to day, dusk, night, dawn   |
| F6          | Time ten times as fast, and back |
| F7 F8 F9    | A new walker, runner, crawler    |

In the browser's console `__game` is the `GameContext` and `__look(yaw, pitch)` turns the player.

## Next

- [AGENTS.md](../../AGENTS.md): how to work on this code, for people too
- [Features](../features/README.md): what there is and where
- [The `./game` command](cli.md)
