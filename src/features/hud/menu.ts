import type { GameContext } from "../../core/types";
import { playerStatus as ps, setSensitivity } from "../player/status";
import { noise, resumeAudio, tone } from "../player/audio";
import { setVolume } from "../audio/engine";
import { volume } from "../audio/volume";

/** Menu screens: loading, start, pause and death, plus the controls and settings pages. */
export type MenuScreen = "loading" | "start" | "pause" | "death";

export const key = (label: string) => `<kbd class="key">${label}</kbd>`;

const mouse = (side: "l" | "r") =>
  `<kbd class="key mouse"><svg viewBox="0 0 20 27" fill="none" stroke="currentColor" stroke-width="2"><path d="${
    side === "l" ? "M10 2C5 2 2 5 2 9.500V12h8z" : "M10 2c5 0 8 3 8 7.5V12h-8z"
  }" fill="currentColor" stroke="none"/><path d="M2 10c0-5 3-8 8-8s8 3 8 8v7c0 5-3 8-8 8s-8-3-8-8zM10 2v10M2 12h16"/></svg></kbd>`;

const TIPS = [
  "Pull your arrows out of the ground and the dead to use them again.",
  "A clean shot to the head drops anything that walks.",
  "Running is loud. Crouch and they may pass you by.",
  "Drawn too long, the bow starts to shake.",
  "The knife is quiet, but you have to be close enough to smell them.",
  "Arrows fall as they fly. Aim high at long range.",
  "After dark, the fire in the square lights five arrows at a time.",
  "A mended door buys time. Clear the doorstep first, then press E.",
  "An arrow in the back turns the dead away from a door and on to you.",
  "Press T for the map. Click a place on it and dots show you the way.",
  "Tomas has arrows and Marta treats wounds, once by day and once by night.",
];

const item = (act: string, label: string, extra = "") =>
  `<button class="vod-item" data-act="${act}"><span>${label}</span>${extra}</button>`;

export const MENU_HTML = `
  <div id="vod-loading" class="vod-screen show">
    <div class="vod-logo" role="img" aria-label="Village of the Dead"></div>
    <div class="vod-loadrow">
      <div class="vod-pull"><span><i></i></span></div>
      <div id="vod-tip"></div>
    </div>
  </div>

  <div id="vod-start" class="vod-screen vod-menu">
    <div class="vod-col">
      <div class="vod-logo" role="img" aria-label="Village of the Dead"></div>
      <div class="vod-list">
        ${item("play", "Enter the village")}
        ${item("controls", "Controls")}
        ${item("settings", "Settings")}
      </div>
    </div>
    <div class="vod-foot">${key("&uarr;")}${key("&darr;")}<span>Choose</span>${key("Enter")}<span>Confirm</span></div>
  </div>

  <div id="vod-pause" class="vod-screen vod-menu">
    <div class="vod-col">
      <div class="vod-head">Paused</div>
      <p class="vod-line" id="vod-when"></p>
      <div class="vod-rule"></div>
      <div class="vod-list">
        ${item("play", "Resume")}
        ${item("controls", "Controls")}
        ${item("settings", "Settings")}
        ${item("restart", "Start over")}
      </div>
    </div>
    <div class="vod-foot">${key("&uarr;")}${key("&darr;")}<span>Choose</span>${key("Enter")}<span>Confirm</span></div>
    <div class="vod-page folk" id="vod-p-folk">
      <h2 id="vod-alive"></h2>
      <div class="vod-rule"></div>
      <div id="vod-people"></div>
      <p class="vod-goal">Keep the villagers alive until dawn. After the evening bell, find whoever is still out and bring them home. Press ${key("E")}to talk.</p>
    </div>
  </div>

  <div id="vod-death" class="vod-screen">
    <div class="vod-col">
      <div class="vod-head">You died</div>
      <div class="vod-fate">
        <b id="vod-s-alive"></b>
        <span id="vod-s-lost"></span>
        <div id="vod-s-folk"></div>
      </div>
      <div class="vod-rule"></div>
      <div class="vod-tally">
        <div><span>Time survived</span><b id="vod-s-time">0:00</b></div>
        <div><span>Nights survived</span><b id="vod-s-nights">0</b></div>
        <div><span>Killed</span><b id="vod-s-kills">0</b></div>
        <div><span>Headshots</span><b id="vod-s-heads">0</b></div>
      </div>
      <div class="vod-list">${item("reload", "Try again", key("R"))}</div>
    </div>
  </div>

  <div class="vod-page" id="vod-p-controls">
    <h2>Controls</h2>
    <div class="vod-rule"></div>
    <div class="vod-keys">
      <span>${key("W")}${key("A")}${key("S")}${key("D")}</span><span>Move</span>
      <span>${key("Shift")}</span><span>Run, loud and tiring</span>
      <span>${key("C")}</span><span>Crouch, quieter</span>
      <span>${key("Space")}</span><span>Jump</span>
      <span>${mouse("l")}</span><span>Shoot the drawn arrow. Knife: slash</span>
      <span>${mouse("r")}</span><span>Hold to draw the bow, let go to lower it. Knife: heavy stab</span>
      <span>${key("1")}${key("2")}</span><span>Bow or knife, or turn the wheel</span>
      <span>${key("E")}</span><span>Pick up arrows<span class="vod-ifolk">, talk, mend a door, light arrows</span></span>
      <span>${key("T")}</span><span>Map. Click on it to mark a place</span>
      <span>${key("M")}</span><span>Sound off and on</span>
      <span>${key("Esc")}</span><span>Pause</span>
    </div>
  </div>

  <div class="vod-page" id="vod-p-settings">
    <h2>Settings</h2>
    <div class="vod-rule"></div>
    <label class="vod-row vod-sens"><span>Volume</span><output id="vod-volval"></output>
      <input id="vod-vol" type="range" min="0" max="100" step="5" />
    </label>
    <button class="vod-row" id="vod-mute"><span>Sound</span><b></b></button>
    <label class="vod-row vod-sens"><span>Mouse sensitivity</span><output id="vod-sensval"></output>
      <input id="vod-sens" type="range" min="0.2" max="3" step="0.05" />
    </label>
    <button class="vod-row" id="vod-full"><span>Full screen</span><b>Off</b></button>
  </div>
`;

const tick = () =>
  noise({ type: "bandpass", freq: 2100, q: 1.2, dur: 0.05, gain: 0.05 });
const thud = () => {
  tone({ freq: 120, freqEnd: 58, dur: 0.16, gain: 0.16 });
  noise({ type: "lowpass", freq: 900, dur: 0.09, gain: 0.12 });
};

export function createMenu(ctx: GameContext, wrap: HTMLElement) {
  const $ = <T extends HTMLElement>(id: string) =>
    wrap.querySelector("#" + id) as T;
  const screens: Record<MenuScreen, HTMLElement> = {
    loading: $("vod-loading"),
    start: $("vod-start"),
    pause: $("vod-pause"),
    death: $("vod-death"),
  };
  const pages: Record<string, HTMLElement> = {
    controls: $("vod-p-controls"),
    settings: $("vod-p-settings"),
  };
  let current: MenuScreen | null = "loading";
  let page = "";
  let items: HTMLButtonElement[] = [];
  let at = 0;

  // ------------------------------------------------------------ loading
  const pull = wrap.querySelector(".vod-pull span") as HTMLElement;
  const pullIn = pull.firstElementChild as HTMLElement;
  const tip = $("vod-tip");
  let best = 0;
  /** The total grows while modules load, so only ever move forward. */
  function progress(f: number) {
    if (f <= best) return;
    best = Math.min(1, f);
    pull.style.transform = `translateX(${(best - 1) * 100}%)`;
    pullIn.style.transform = `translateX(${(1 - best) * 100}%)`;
  }
  let tipAt = Math.floor(Math.random() * TIPS.length);
  const nextTip = () => (tip.textContent = TIPS[tipAt++ % TIPS.length]);
  nextTip();
  const tipTimer = setInterval(nextTip, 5000);

  // ------------------------------------------------------------ starting play
  /**
   * The player module takes the pointer on any click. The browser refuses for
   * about a second after Esc, so a refused request is repeated for a moment.
   */
  let wantUntil = 0;
  const canvas = ctx.renderer.domElement;
  document.addEventListener("click", () => {
    wantUntil = performance.now() + 2500;
  });
  document.addEventListener("pointerlockerror", () => {
    if (performance.now() > wantUntil) return;
    const until = wantUntil;
    setTimeout(() => {
      if (document.pointerLockElement || (current !== "start" && !paused()))
        return;
      canvas.click();
      wantUntil = until;
    }, 300);
  });
  const paused = () => current === "pause";

  // ------------------------------------------------------------ pages
  function openPage(name: string) {
    page = page === name ? "" : name;
    for (const [k, el] of Object.entries(pages))
      el.classList.toggle("open", k === page);
    wrap.classList.toggle("paged", page !== "");
  }

  const sens = $<HTMLInputElement>("vod-sens");
  const sensVal = $("vod-sensval");
  const showSens = () => (sensVal.textContent = ps.sensitivity.toFixed(2));
  sens.value = String(ps.sensitivity);
  showSens();
  sens.addEventListener("input", () => {
    setSensitivity(parseFloat(sens.value));
    showSens();
    tick();
  });
  const vol = $<HTMLInputElement>("vod-vol");
  const mute = $("vod-mute");
  const showVol = () => {
    const pc = Math.round(volume.level * 100);
    vol.value = String(pc);
    $("vod-volval").textContent = volume.muted ? "Muted" : `${pc}%`;
    (mute.lastElementChild as HTMLElement).textContent = volume.muted
      ? "Off"
      : "On";
  };
  showVol();
  vol.addEventListener("input", () => {
    const v = Number(vol.value) / 100;
    // whoever moves the slider wants to hear something
    setVolume(v, v === 0);
    showVol();
    tick();
  });
  const toggleSound = () => {
    // back on from a slider that stands at nothing: loud enough to be heard
    setVolume(
      volume.muted && !volume.level ? 0.5 : volume.level,
      !volume.muted,
    );
    showVol();
  };
  mute.addEventListener("click", () => {
    toggleSound();
    thud();
  });
  addEventListener("keydown", (e) => {
    if (e.code !== "KeyM" || e.repeat || e.ctrlKey || e.metaKey || e.altKey)
      return;
    if (current === "loading") return;
    toggleSound();
    if (!current)
      ctx.events.emit("notice", {
        title: volume.muted ? "Sound off" : "Sound on",
        text: "Press M to change it. The volume is in the settings.",
        tone: "info",
      });
  });
  const sliders = [vol, sens];
  const full = $("vod-full");
  full.addEventListener("click", () => {
    thud();
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else document.documentElement.requestFullscreen().catch(() => {});
  });
  document.addEventListener("fullscreenchange", () => {
    (full.lastElementChild as HTMLElement).textContent =
      document.fullscreenElement ? "On" : "Off";
  });
  // clicks on a page must not reach the document, where they would start play
  for (const el of Object.values(pages))
    el.addEventListener("click", (e) => e.stopPropagation());

  // ------------------------------------------------------------ entries
  let armed: HTMLElement | null = null;
  function disarm() {
    if (!armed) return;
    armed.firstElementChild!.textContent = "Start over";
    armed = null;
  }
  function focus(i: number, sound = true) {
    if (!items.length) return;
    const n = (i + items.length) % items.length;
    if (n !== at || !items[n].classList.contains("on")) {
      if (sound) tick();
      if (armed && armed !== items[n]) disarm();
    }
    at = n;
    items.forEach((el, k) => el.classList.toggle("on", k === n));
  }
  function act(el: HTMLElement, e: Event) {
    thud();
    const what = el.dataset.act!;
    if (what === "play") return; // goes on to the document: take the pointer
    e.stopPropagation();
    if (what === "reload") location.reload();
    else if (what === "restart") {
      // a lost run cannot be undone, so ask once more in place
      if (armed) location.reload();
      armed = el;
      el.firstElementChild!.textContent = "Lose this run?";
    } else openPage(what);
  }
  wrap.querySelectorAll<HTMLButtonElement>(".vod-item").forEach((el) => {
    el.tabIndex = -1;
    el.addEventListener("pointerenter", () => focus(items.indexOf(el)));
    el.addEventListener("click", (e) => act(el, e));
  });

  addEventListener("keydown", (e) => {
    if (!current || current === "loading" || e.ctrlKey || e.metaKey || e.altKey)
      return;
    resumeAudio();
    const onSlider = sliders.includes(
      document.activeElement as HTMLInputElement,
    );
    switch (e.code) {
      case "ArrowUp":
      case "KeyW":
        focus(at - 1);
        break;
      case "ArrowDown":
      case "KeyS":
        focus(at + 1);
        break;
      case "ArrowLeft":
      case "ArrowRight":
        // the first slider moves even when none is focused
        if (page !== "settings" || onSlider) return;
        vol.focus();
        return;
      case "Enter":
      case "NumpadEnter":
      case "Space":
        if (e.repeat) break;
        if (items[at]) items[at].click();
        break;
      case "Escape":
        if (page) openPage(page);
        break;
      case "KeyR":
        if (current === "death") location.reload();
        return;
      default:
        return;
    }
    for (const s of sliders) s.blur();
    e.preventDefault();
  });

  function show(next: MenuScreen | null) {
    if (next === current) return;
    current = next;
    for (const [k, el] of Object.entries(screens))
      el.classList.toggle("show", k === next);
    if (page) openPage(page);
    disarm();
    for (const s of sliders) s.blur();
    if (next !== "loading") clearInterval(tipTimer);
    items = next
      ? [...screens[next].querySelectorAll<HTMLButtonElement>(".vod-item")]
      : [];
    at = 0;
    focus(0, false);
  }

  return { show, progress, $ };
}
