# Git and the live site

## Branches and commits

- `main` is what is online. Work on `feat/<what>`, `fix/<what>` or `chore/<what>`.
- One commit per change that makes sense alone, and that passes `./game check` and `./game test`.
- The message says what changes for the player or developer, in one plain line: `The river carries barrels along`. Give the reason below it when it is not obvious.
- Commit under your own name. No AI tool is credited anywhere in git or GitHub.
- The repository is public. Use the address GitHub gives you for commits (`…@users.noreply.github.com`) if yours should not be seen.

GitHub runs `./game check`, `./game test` and `./game build` for every pull request and every push to `main` (`.github/workflows/checks.yml`). It has no graphics card, so it runs no play-tests: run them before you merge, and say in the pull request which ones.

## Publishing

**A push to `main` publishes the game.** Vercel builds it (`npm run build`) and puts it at <https://zombie-village-alpha.vercel.app> within a few minutes.

After a push, open the live site and see that it loads and starts. A bot can do it too:

```bash
GAME_URL=https://zombie-village-alpha.vercel.app ./game shot --name live
```

Play-tests that import source files (`/src/…`) work only with the local server.

`vercel.json` lets browsers keep the assets but ask whether they changed, so a changed model is seen soon after. A first visit downloads about 120 MB; keep it from growing ([pictures](models-and-pictures.md#pictures)).

## Large files

Models, Blender files and pictures are kept in git itself, not in LFS. Every version stays in the history for good: commit a model when it is finished, not each attempt.
