# Realistic zombies with Mixamo

The game ships with CC0 stylised zombies (Quaternius, see bottom). If you download the Mixamo set below and run **one
command**, the game automatically uses the Mixamo characters and animations instead. Delete
`public/assets/mixamo/manifest.json` to go back to the CC0 zombies.

Mixamo needs a free Adobe login, so this is a manual 10 minute job.

## 1. Characters (4 files)

On <https://www.mixamo.com> > **Characters**, search and pick each one, then **Download**:

| Character              | Format            | Pose   |
| ---------------------- | ----------------- | ------ |
| Zombiegirl W Kurniawan | FBX Binary (.fbx) | T-pose |
| Copzombie L Actisdato  | FBX Binary (.fbx) | T-pose |
| Yaku J Ignite          | FBX Binary (.fbx) | T-pose |
| Warzombie F Pedroso    | FBX Binary (.fbx) | T-pose |

If Mixamo gives you a `.zip` (character + textures), unzip it. Save the `.fbx` **and its texture files / `.fbm`
folder next to it** in:

```
raw-assets/mixamo/characters/
```

(Keep the original file names; e.g. `Zombiegirl W Kurniawan.fbx`.)

## 2. Animations (12 files)

For every animation, open any of the characters (or "Upload Character" with the T-pose FBX), search the animation, and
download with these settings: **Format: FBX Binary (.fbx)**, **Skin: Without Skin**, **Frames per second: 30**,
**Keyframe Reduction: none**, and **In Place: ON** wherever the checkbox is offered (walk / run / crawl / idle).

| Mixamo animation name                                                                       | Used for                 | Saved file name (keep Mixamo's default) |
| ------------------------------------------------------------------------------------------- | ------------------------ | --------------------------------------- |
| Zombie Idle                                                                                 | standing / loitering     | `Zombie Idle.fbx`                       |
| Zombie Walk                                                                                 | shambling                | `Zombie Walk.fbx`                       |
| Zombie Running                                                                              | sprinting runners        | `Zombie Running.fbx`                    |
| Zombie Crawl                                                                                | crawlers                 | `Zombie Crawl.fbx`                      |
| Running Crawl                                                                               | fast crawlers (optional) | `Running Crawl.fbx`                     |
| Zombie Attack                                                                               | main melee swing         | `Zombie Attack.fbx`                     |
| Zombie Punching                                                                             | second melee swing       | `Zombie Punching.fbx`                   |
| Zombie Scream                                                                               | spotting the player      | `Zombie Scream.fbx`                     |
| Zombie Reaction Hit                                                                         | flinch when shot         | `Zombie Reaction Hit.fbx`               |
| Zombie Dying                                                                                | death 1                  | `Zombie Dying.fbx`                      |
| Zombie Death                                                                                | death 2                  | `Zombie Death.fbx`                      |
| Crawl death (e.g. "Zombie Crawl Death" / "Dying Crawl" - any crawl + death/dying animation) | crawler death            | keep default name                       |

Save them all in:

```
raw-assets/mixamo/animations/
```

The converter picks the role of each file from its name (`crawl`+`death` = crawler death, `running`+`crawl` = fast
crawl, `scream`, `reaction`/`hit`, `dying`, `death`, `punch`, `attack`, `run`, `walk`, `idle`). A file named exactly like a
role (`idle.fbx`, `attack1.fbx`, `death2.fbx`, ...) also works. Missing clips fall back to a similar one (no scream ->
attack, no crawl death -> death 1, no second attack -> first), so you can start with fewer files.

## 3. Convert (one command)

From the project root (Blender 5.x on the PATH):

```
blender -b --factory-startup --python tools/mixamo/convert.py -- raw-assets/mixamo public/assets/mixamo
```

This writes `public/assets/mixamo/char_*.glb`, `anim_*.glb` and `manifest.json`
(`{ "characters": [...], "animations": { "idle": "...", "walk": "...", "run": "...", "crawl": "...", "attack1": "...",
"attack2": "...", "scream": "...", "hit": "...", "death1": "...", "death2": "...", "crawlDeath": "..." } }`).
Check the log for `[skip]` / `[warn]` lines. Reload the game; the console prints
`[zombies] using mixamo characters (4 skins)`.

## Notes

- Walk, run and crawl clips are made in place at runtime (hips X/Z drift removed) so zombies never slide or snap back.
- The character is scaled to 1.78 m automatically; per-zombie scale varies +-7 %.
- Hit boxes (capsules + a head sphere) are generated from the skeleton, so they fit any Mixamo character.
- Grime (dirt, dried blood, desaturation) is applied on top of the Mixamo textures in code.
- Tuning (speeds, timings, waves): `src/features/zombies/tuning.ts` and `ZOMBIE_KINDS` in `src/core/config.ts`.

## Credits for the bundled CC0 zombies

Quaternius "Zombie Apocalypse Kit" characters (Zombie, Sam, Matt, Shaun, Lis), CC0 / public domain, downloaded from
Poly Pizza (<https://poly.pizza/bundle/Post-Apocolypse-Pack-jg0We8Clu0>); converted with `tools/zombies/convert.py`.
