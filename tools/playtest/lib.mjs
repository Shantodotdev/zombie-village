import puppeteer from "puppeteer-core";
export const OUT = "/tmp/village-playtest/shots";
export async function open(query = "debug", size = [1600, 900]) {
  const browser = await puppeteer.launch({
    executablePath: "/usr/bin/google-chrome",
    headless: true,
    userDataDir:
      "/tmp/village-playtest/chrome-profile-" + (process.env.PROFILE ?? "main"),
    args: [
      "--use-angle=gl-egl",
      "--ignore-gpu-blocklist",
      "--enable-gpu",
      "--mute-audio",
      "--no-first-run",
      "--disk-cache-size=30000000",
      "--autoplay-policy=no-user-gesture-required",
      `--window-size=${size[0]},${size[1]}`,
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
  await page.goto(`http://127.0.0.1:5173/?${query}`, { waitUntil: "load" });
  await page.waitForFunction(() => window.__game?.player && window.__look, {
    timeout: 120000,
    polling: 500,
  });
  // the loop (and with it the debug overlay) starts once the loading screen is done
  await page.waitForFunction(
    () => [...document.body.children].some((e) => /\d fps/.test(e.textContent)),
    { timeout: 120000, polling: 300 },
  );
  await new Promise((r) => setTimeout(r, 2500));
  return { browser, page, logs };
}
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const overlay = (page) =>
  page.evaluate(
    () =>
      [...document.body.children]
        .map((e) => e.textContent)
        .find((t) => /fps/.test(t ?? "")) ?? "",
  );
export const shot = (page, name) =>
  page.screenshot({ path: `${OUT}/${name}.jpg`, type: "jpeg", quality: 85 });
