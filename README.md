# Village of the Dead

A first-person survival game in the browser. Seven villagers live here. By day they work; at night the dead come for them. How many are still alive at dawn is your score.

## Start

Play it online: https://zombie-village-alpha.vercel.app (a large download, so the first start takes a while).

Or on your own computer: double-click `play.sh` (or run it in a terminal). It starts the game and opens it in your browser at http://localhost:5173. Keep the terminal open while you play.

## Controls

| Key              | What it does                                                       |
| ---------------- | ------------------------------------------------------------------ |
| W A S D, mouse   | Walk, look                                                         |
| Shift, C, Space  | Sprint, crouch, jump                                               |
| 1 / 2 or wheel   | Bow / knife                                                        |
| Hold right click | Draw the bow, let go to lower it; heavy stab with the knife        |
| Left click       | Shoot the drawn arrow; quick stab with the knife                   |
| E                | Pick up arrows, talk, lead someone home, mend a door, light arrows |
| T                | Map: wheel zooms, drag moves it, click sets or removes your mark   |
| M                | Sound off and on; the volume is in the settings                    |
| Esc              | Pause                                                              |
| R                | Start again after death                                            |

## A day and a night

- The day lasts 3 minutes. Collect arrows, learn the paths, visit Tomas (arrows) and Marta (treats wounds). Each helps once by day and once by night. Owalis, who gathers flowers and tends the lamps, gives you a flower charm once a day; it slowly mends your wounds until dawn.
- The evening bell sends everyone home. One person always stays out too long: find them, press E, and walk them back.
- The night lasts 12 minutes and gets worse as it goes on. At first there is moonlight and crickets. The crickets stop, at midnight the bell rings by itself, lamps begin to fail and there are voices in the forest. It grows darker, and one lamp in two goes out until dawn, except those Owalis has tended. Early on thick fog rolls in and stays until dawn, growing denser. Towering dark figures, not quite human in shape, stand far out in it and now and then walk, slowly; they do nothing, and whoever goes there finds nobody. In the last third the moon is red, mist lies over the ground and far lightning shows what stands in the fields. Later nights turn bad sooner.
- The dead attack homes that have people in them. Pull them away with an arrow, clear the doorstep, then mend the door with E. A door gives way board by board. Your own arrows chip it too, and a fire arrow sets it alight and burns most of it away; a second one brings it down. E beats the flames out. When it is down, everybody inside runs for the next home with the dead behind them, gets out of breath, stumbles, and beats on the door there. Whoever is caught can still be saved for about two seconds: kill what holds them. The dead stay to eat, and are easy to surprise then.
- Crawlers go on hands and feet, some bent over backwards. They scuttle, stop dead, and leap from almost three metres. They want nobody but you. The map shows homes in danger, never the dead.
- The river is wide, deep and strong: it carries you off. Swim across the current to the bank (Shift for strong strokes), or cross by the bridge. The dead swim it too, heads above the water, and are swept along.
- The farm dog tags along for a while by day and stays with you all night; when one of the dead comes near it steps out towards it and barks.
- The dead hit hard: a few blows kill you. The knife is slow and short, a last resort rather than a way to fight.
- The fire in the square lights five arrows at a time. Burning zombies set others alight, and burn you too if you step into the flames, even once they have fallen. Water puts them out.
- Good hits take the dead apart: a deadly arrow to the head usually takes it off, arrows to arms and legs can sever them, and so can the knife. One without a leg keeps crawling, one without an arm hits weaker. What falls stays where it fell all night (your arrows with it) until the morning sun burns it to ash.
- Wear headphones: every step of the dead comes from where it falls, and sounds dull from behind a wall.
- The dead burn at dawn. Whoever lives comes out again; whoever died stays dead, and their house stays dark.

## Changing the game

[docs/](docs/README.md) explains the code, feature by feature, and [AGENTS.md](AGENTS.md) how to work on it, for people and coding agents alike. You need Node 24:

```bash
npm ci
./game dev     # play it at http://127.0.0.1:5173, with ?debug for time travel and extra zombies
./game help    # checks, tests, pictures, models
```

`./game build` writes a version to `dist/` that any web server can host. Every model has a Blender file in `blender/`; its [README](blender/README.md) tells how to edit one and put it back into the game.

Credits for all free assets are in `public/assets/CREDITS.md`, `public/assets/sounds/CREDITS.md` and `public/assets/villagers/CREDITS.md`.
