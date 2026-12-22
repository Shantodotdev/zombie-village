# Automated play-tests

Drive the running game (`npm run dev`) in headless Chrome. Needs `npm i --no-save puppeteer-core` and `mkdir -p /tmp/village-playtest/shots`.

`node tools/playtest/soak2.mjs` plays a whole night with a bot that defends homes (13 min); `perf35.mjs` measures 35 zombies up close; `raid`, `escort`, `dawn`, `fire`, `mend`, `owl` (Owalis: `mill` or `lamps`), `home`, `crowd`, `realhit` (arrows and knife take parts off), `corpses` (many bodies lie till the sun comes) check one feature each; `burst` (a door goes down and those inside run) and `caught` (one is caught, eaten or saved) show what becomes of villagers; `bent` (crawlers come for you), `ears` (which ear hears a step from where); `gclose.mjs` shows wounds from close by; `v2.mjs` takes screenshots from given spots.
