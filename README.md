# Village of the Dead

A first-person survival game in the browser. Seven villagers live here. By day they work; at night the dead come for them. How many are still alive at dawn is your score.

## Start

Double-click `play.sh` (or run it in a terminal). It starts the game and opens it in your browser at http://localhost:5173. Keep the terminal open while you play.

## Controls

| Key                      | What it does                                                       |
| ------------------------ | ------------------------------------------------------------------ |
| W A S D, mouse           | Walk, look                                                         |
| Shift, C, Space          | Sprint, crouch, jump                                               |
| 1 / 2 or wheel           | Bow / knife                                                        |
| Hold left click, release | Draw and shoot; quick stab with the knife                          |
| Q                        | Ease the bow back without shooting                                 |
| Right click              | Zoom while drawing; heavy stab with the knife                      |
| E                        | Pick up arrows, talk, lead someone home, mend a door, light arrows |
| T                        | Map: wheel zooms, drag moves it, click sets or removes your mark   |
| Esc                      | Pause                                                              |
| R                        | Start again after death                                            |

## A day and a night

- The day lasts 3 minutes. Collect arrows, learn the paths, visit Tomas (arrows) and Marta (treats wounds). Each helps once by day and once by night. Owalis, who gathers flowers and tends the lamps, gives you a flower charm once a day; it slowly mends your wounds until dawn.
- The evening bell sends everyone home. One person always stays out too long: find them, press E, and walk them back.
- The night lasts 12 minutes and gets worse as it goes on. At first there is moonlight and crickets. The crickets stop, at midnight the bell rings by itself, lamps begin to fail and there are voices in the forest. In the last third the moon is red, mist lies over the ground and far lightning shows what stands in the fields. Later nights turn bad sooner.
- The dead attack homes that have people in them. Pull them away with an arrow, clear the doorstep, then mend the door with E. Once a door breaks, whoever is inside has only seconds.
- The river carries you off where it is deep. Swim across the current to the bank (Shift for strong strokes), or cross at a shallow place or by the bridge. The dead are swept along too.
- The fire in the square lights five arrows at a time. Burning zombies set others alight. Water puts them out.
- Good hits take the dead apart: a deadly arrow to the head usually takes it off, arrows to arms and legs can sever them, and so can the knife. One without a leg keeps crawling, one without an arm hits weaker. What falls stays where it fell all night (your arrows with it) until the morning sun burns it to ash.
- The dead burn at dawn. Whoever lives comes out again; whoever died stays dead, and their house stays dark.

## Debug

Add `?debug` to the address: F1-F4 jump to day, dusk, night, dawn; F6 speeds time up; F7-F9 spawn a walker, runner, crawler.

## Building

`npm run build` writes a version to `dist/` that any web server can host. Credits for all free assets are in `public/assets/CREDITS.md`, `public/assets/sounds/CREDITS.md` and `public/assets/villagers/CREDITS.md`.
