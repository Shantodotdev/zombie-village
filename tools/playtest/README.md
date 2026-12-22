# Automated play-tests

Drive the running game (`npm run dev`) in headless Chrome. Needs `npm i --no-save puppeteer-core` and `mkdir -p /tmp/village-playtest/shots`.

`node tools/playtest/soak2.mjs` plays a whole night with a bot that defends homes (9 min); `perf35.mjs` measures 35 zombies up close; `raid`, `escort`, `dawn`, `fire`, `mend`, `owl` (Owalis: `mill` or `lamps`), `home`, `crowd` check one feature each; `v2.mjs` takes screenshots from given spots.
