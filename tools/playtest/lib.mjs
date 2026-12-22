// What every play-test shares: a browser with the game in it, a clock, and pictures.
import fs from "node:fs";
import path from "node:path";
import puppeteer from "puppeteer-core";

const SANDBOX = path.resolve(import.meta.dirname, "../../.sandbox");
/** Pictures land here. */
export const OUT = path.join(SANDBOX, "shots");
export const URL_GAME = process.env.GAME_URL ?? "http://127.0.0.1:5173";

const CHROMES = [
  process.env.CHROME,
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
];

/** Browsers at a time. More of them once froze the whole computer. */
const SEATS = 2;

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** Waits for one of the seats; it is given back when this process ends. */
async function takeSeat() {
  fs.mkdirSync(SANDBOX, { recursive: true });
  for (let told = false; ;) {
    for (let i = 0; i < SEATS; i++) {
      const file = path.join(SANDBOX, `browser-${i}.lock`);
      try {
        fs.writeFileSync(file, String(process.pid), { flag: "wx" });
        const leave = () => fs.rmSync(file, { force: true });
        process.on("exit", leave);
        for (const s of ["SIGINT", "SIGTERM"])
          process.on(s, () => process.exit(1));
        return i;
      } catch {
        const pid = Number(fs.readFileSync(file, "utf8").trim() || 0);
        if (pid && !alive(pid)) fs.rmSync(file, { force: true });
      }
    }
    if (!told) console.log("waiting for another play-test to finish");
    told = true;
    await sleep(500);
  }
}

/** A page in headless Chrome. `logs` fills with what it prints; errors make the test fail. `extra`: more switches for Chrome. */
export async function launch(size = [1280, 720], extra = []) {
  const executablePath = CHROMES.find((c) => c && fs.existsSync(c));
  if (!executablePath)
    throw new Error("no Chrome found: set CHROME to its path");
  const seat = await takeSeat();
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await puppeteer.launch({
    executablePath,
    headless: true,
    userDataDir: path.join(SANDBOX, `chrome-${seat}`),
    args: [
      ...(process.platform === "linux" ? ["--use-angle=gl-egl"] : []),
      "--ignore-gpu-blocklist",
      "--enable-gpu",
      "--mute-audio",
      "--no-first-run",
      "--disk-cache-size=30000000",
      "--autoplay-policy=no-user-gesture-required",
      `--window-size=${size[0]},${size[1]}`,
      ...extra,
    ],
    defaultViewport: { width: size[0], height: size[1] },
  });
  const page = (await browser.pages())[0];
  const logs = [];
  page.on("console", (m) =>
    logs.push(`${m.type()}: ${m.text()}`.slice(0, 400)),
  );
  page.on("pageerror", (e) =>
    logs.push("PAGEERROR " + e.message.slice(0, 400)),
  );
  browser.on("disconnected", () => {
    const bad = faults(logs);
    if (!bad.length) return;
    console.log(`${bad.length} errors on the page, the first:\n${bad[0]}`);
    process.exitCode = 1;
  });
  return { browser, page, logs };
}

/**
 * The game past its loading screen. `window.__game` is the GameContext, `__look(yaw, pitch)` aims
 * (yaw 0 looks to -Z). Close the browser in a `finally`.
 */
export async function open(query = "debug", size = [1280, 720], extra = []) {
  const { browser, page, logs } = await launch(size, extra);
  try {
    await page.goto(`${URL_GAME}/?${query}`, { waitUntil: "load" });
    await page.waitForFunction(() => window.__game?.player && window.__look, {
      timeout: 120000,
      polling: 500,
    });
    // the loop (and with it the debug overlay) starts once the loading screen is done
    await page.waitForFunction(
      () =>
        [...document.body.children].some((e) => /\d fps/.test(e.textContent)),
      { timeout: 120000, polling: 300 },
    );
    await sleep(2500);
    return { browser, page, logs };
  } catch (err) {
    await browser.close();
    throw err;
  }
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Errors of the page, without the picture list of an optional model set that is not there. */
export const faults = (logs) =>
  logs.filter((l) => /^(error|PAGEERROR)/.test(l) && !/404/.test(l));

/** The text of the debug overlay: fps, draw calls, triangles, time. */
export const overlay = (page) =>
  page.evaluate(
    () =>
      [...document.body.children]
        .map((e) => e.textContent)
        .find((t) => /fps/.test(t ?? "")) ?? "",
  );

export const shot = (page, name) =>
  page.screenshot({ path: `${OUT}/${name}.jpg`, type: "jpeg", quality: 90 });
