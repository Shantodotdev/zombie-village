import type { GameContext, System } from "../core/types";
import { DUSK_LENGTH } from "../core/config";
import {
  playerStatus as ps,
  weaponStatus as ws,
  setSensitivity,
} from "../player/status";

const ARROW_SVG = `<svg viewBox="0 0 38 14" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M2 7h30"/><path d="M32 3l5 4-5 4z" fill="currentColor"/><path d="M2 7l-1-4M2 7l-1 4M6 7L4.5 3.4M6 7l-1.5 3.6"/></svg>`;

function fmt(sec: number): string {
  sec = Math.max(0, Math.ceil(sec));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

type Screen = "loading" | "start" | "hud" | "pause" | "death";

export async function createHud(ctx: GameContext): Promise<System> {
  const root = ctx.uiRoot;
  const wrap = document.createElement("div");
  wrap.innerHTML = `
    <div id="vod-loading" class="vod-screen show">
      <div class="vod-logo">Village of the <b>Dead</b></div>
      <div class="vod-sub">Survive the night</div>
      <div class="vod-bar"><i id="vod-loadbar"></i></div>
      <div class="vod-loadtext" id="vod-loadtext">Loading</div>
    </div>

    <div id="vod-start" class="vod-screen">
      <div class="vod-logo">Village of the <b>Dead</b></div>
      <div class="vod-sub">Survive until dawn</div>
      <div class="vod-click">Click to play</div>
      <div class="vod-controls">
        <span><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd></span><span>Move</span>
        <span><kbd>Shift</kbd></span><span>Sprint</span>
        <span><kbd>C</kbd></span><span>Crouch (quieter)</span>
        <span><kbd>Space</kbd></span><span>Jump</span>
        <span><kbd>1</kbd> <kbd>2</kbd> / wheel</span><span>Bow / Knife</span>
        <span><kbd>LMB</kbd></span><span>Hold to draw the bow, release to shoot. Knife: slash</span>
        <span><kbd>RMB</kbd></span><span>Zoom while drawn. Knife: heavy stab</span>
        <span><kbd>E</kbd></span><span>Pick up arrows</span>
      </div>
    </div>

    <div id="vod-pause" class="vod-screen">
      <div class="vod-logo">Paused</div>
      <button class="vod-btn" id="vod-resume">Resume</button>
      <label class="vod-sens">Mouse sensitivity
        <input id="vod-sens" type="range" min="0.2" max="3" step="0.05" />
      </label>
    </div>

    <div id="vod-death" class="vod-screen">
      <div class="vod-death-title">You died</div>
      <div class="vod-stats">
        <div><b id="vod-s-nights">0</b><span>Nights survived</span></div>
        <div><b id="vod-s-kills">0</b><span>Kills</span></div>
        <div><b id="vod-s-heads">0</b><span>Headshots</span></div>
        <div><b id="vod-s-time">0:00</b><span>Time</span></div>
      </div>
      <button class="vod-btn" id="vod-retry">Try again</button>
      <div class="vod-keyhint">or press <kbd>R</kbd></div>
    </div>

    <div id="vod-hud">
      <div id="vod-phase"></div>
      <div id="vod-wave"></div>
      <div id="vod-feed"></div>
      <div id="vod-cross"><i class="l"></i><i class="r"></i><i class="d"></i><div class="dot"></div></div>
      <div id="vod-hit"><i></i><i></i><i></i><i></i></div>
      <div id="vod-hint"></div>
      <div id="vod-title"><div class="t"></div><div class="s"></div></div>
      <div id="vod-status">
        <div class="vod-meter" id="vod-hp"><i></i></div>
        <div class="vod-meter" id="vod-st"><i></i></div>
      </div>
      <div id="vod-ammo">
        <div class="wname" id="vod-wname">Bow</div>
        <div class="count" id="vod-count">${ARROW_SVG}<span id="vod-arrows">0</span></div>
        <div id="vod-slots"><b id="vod-slot1" class="on">1 Bow</b><b id="vod-slot2">2 Knife</b></div>
      </div>
    </div>
    <div id="vod-flash"></div>
    <div id="vod-vignette"></div>
  `;
  root.appendChild(wrap);
  const $ = <T extends HTMLElement>(id: string) =>
    wrap.querySelector("#" + id) as T;

  const screens: Record<Exclude<Screen, "hud">, HTMLElement> = {
    loading: $("vod-loading"),
    start: $("vod-start"),
    pause: $("vod-pause"),
    death: $("vod-death"),
  };
  const hudEl = $("vod-hud");
  const loadBar = $("vod-loadbar");
  const loadText = $("vod-loadtext");
  const phaseEl = $("vod-phase");
  const hpEl = $("vod-hp");
  const hpFill = hpEl.firstElementChild as HTMLElement;
  const stEl = $("vod-st");
  const stFill = stEl.firstElementChild as HTMLElement;
  const crossEl = $("vod-cross");
  const hintEl = $("vod-hint");
  const arrowsEl = $("vod-arrows");
  const countEl = $("vod-count");
  const wnameEl = $("vod-wname");
  const slot1 = $("vod-slot1");
  const slot2 = $("vod-slot2");
  const titleEl = $("vod-title");
  const waveEl = $("vod-wave");
  const feedEl = $("vod-feed");
  const hitEl = $("vod-hit");
  const vignette = $("vod-vignette");
  const flash = $("vod-flash");
  const sens = $<HTMLInputElement>("vod-sens");

  sens.value = String(ps.sensitivity);
  sens.addEventListener("input", () => setSensitivity(parseFloat(sens.value)));
  // A reload is the only way every module (arrows, cows, zombies, clock) resets.
  $("vod-retry").addEventListener("click", () => location.reload());
  addEventListener("keydown", (e) => {
    if (e.code === "KeyR" && !e.ctrlKey && !e.metaKey && current === "death")
      location.reload();
  });
  $("vod-resume").addEventListener("click", () => {
    try {
      const p = ctx.renderer.domElement.requestPointerLock() as unknown as
        Promise<void> | undefined;
      p?.catch?.(() => {});
    } catch {
      /* try again on next click */
    }
  });

  // -------------------------------------------------------------- loading
  ctx.assets.onProgress = (done, total) => {
    const f = total > 0 ? done / total : 0;
    loadBar.style.width = Math.round(f * 100) + "%";
    loadText.textContent = `Loading ${Math.round(f * 100)}%`;
  };

  // -------------------------------------------------------------- state
  let started = false;
  let everLocked = false;
  let current: Screen = "loading";
  let deathShownAt = -1;
  let stats = { kills: 0, heads: 0, nights: 0, time: 0 };
  let damageFlash = 0;
  let lastFilter = "";
  let hudClock = 0;

  function setScreen(s: Screen) {
    if (s === current) return;
    current = s;
    for (const [k, el] of Object.entries(screens))
      el.classList.toggle("show", k === s);
    hudEl.classList.toggle("show", s === "hud" || s === "pause");
  }

  function announce(title: string, sub = "", color = "") {
    const t = titleEl.querySelector(".t") as HTMLElement;
    const s = titleEl.querySelector(".s") as HTMLElement;
    t.textContent = title;
    t.style.color = color;
    s.textContent = sub;
    titleEl.classList.remove("play");
    void titleEl.offsetWidth;
    titleEl.classList.add("play");
  }

  function restart(el: HTMLElement, cls = "play") {
    el.classList.remove(cls);
    void el.offsetWidth;
    el.classList.add(cls);
  }

  // -------------------------------------------------------------- events
  const ev = ctx.events;
  ev.on("game-start", () => {
    started = true;
    loadBar.style.width = "100%";
  });
  ev.on("arrows-changed", ({ inQuiver }) => {
    arrowsEl.textContent = String(inQuiver);
    countEl.classList.toggle("low", inQuiver <= 5);
  });
  ev.on("weapon-changed", ({ weapon }) => {
    wnameEl.textContent = weapon === "bow" ? "Bow" : "Knife";
    countEl.classList.toggle("knife", weapon === "knife");
    crossEl.classList.toggle("knife", weapon === "knife");
    slot1.classList.toggle("on", weapon === "bow");
    slot2.classList.toggle("on", weapon === "knife");
  });
  ev.on("phase-changed", ({ phase, nightNumber }) => {
    if (!started || ctx.player?.alive === false) return;
    if (phase === "night")
      announce(`Night ${nightNumber}`, "Stay alive until dawn", "#d9c9c4");
    else if (phase === "dusk") announce("Dusk", "Night is falling");
    else if (phase === "dawn") announce("Dawn", "The sun rises");
    else if (phase === "day")
      announce(`Day ${nightNumber + 1}`, "A moment of calm");
  });
  ev.on("night-survived", () => {
    stats.nights++;
    announce("You survived the night", "", "#e6dcae");
  });
  ev.on("wave-started", ({ wave, count }) => {
    waveEl.textContent = `Wave ${wave} - ${count} approaching`;
    restart(waveEl);
  });
  ev.on("zombie-killed", ({ headshot, kind }) => {
    stats.kills++;
    if (headshot) stats.heads++;
    hitEl.classList.toggle("head", headshot);
    restart(hitEl);
    const row = document.createElement("div");
    row.textContent = `${kind}${headshot ? " - headshot" : ""}`;
    if (headshot) row.className = "head";
    feedEl.appendChild(row);
    setTimeout(() => row.remove(), 4600);
    while (feedEl.childElementCount > 5) feedEl.firstElementChild?.remove();
  });
  ev.on("player-damaged", ({ amount }) => {
    damageFlash = Math.min(1, 0.45 + amount / 40);
  });
  ev.on("player-died", () => {
    deathShownAt = hudClock + 1.8;
    ($("vod-s-nights") as HTMLElement).textContent = String(stats.nights);
    ($("vod-s-kills") as HTMLElement).textContent = String(stats.kills);
    ($("vod-s-heads") as HTMLElement).textContent = String(stats.heads);
    ($("vod-s-time") as HTMLElement).textContent = fmt(stats.time);
  });

  // -------------------------------------------------------------- update
  let fullFor = 0;
  let lastHint = "";
  let lastPhaseText = "";

  function update(dt: number) {
    hudClock += dt;
    const locked = document.pointerLockElement != null;
    const player = ctx.player;
    const alive = !player || player.alive;
    if (locked) everLocked = true;

    // screen state
    let want: Screen;
    if (!started) want = "loading";
    else if (!alive) want = hudClock >= deathShownAt ? "death" : "hud";
    else if (locked) want = "hud";
    else if (!everLocked) want = "start";
    else want = "pause";
    setScreen(want);
    hudEl.classList.toggle("paused", current === "pause");

    if (current === "loading") return;
    if (ctx.playing && alive) stats.time += dt;

    // phase indicator
    const t = ctx.time;
    if (t) {
      const sc = t.timeScale || 1;
      const rem = (t.phaseLength - t.phaseTime) / sc;
      let txt = "";
      switch (t.phase) {
        case "day":
          txt = `Day - night falls in ${fmt(rem + DUSK_LENGTH / sc)}`;
          break;
        case "dusk":
          txt = `Dusk - night falls in ${fmt(rem)}`;
          break;
        case "night":
          txt = `Night ${t.nightNumber} - dawn in ${fmt(rem)}`;
          break;
        default:
          txt = `Dawn - day breaks in ${fmt(rem)}`;
      }
      if (txt !== lastPhaseText) {
        phaseEl.textContent = txt;
        phaseEl.classList.toggle("night", t.phase === "night");
        lastPhaseText = txt;
      }
    }

    // health / stamina
    if (player) {
      const hp = Math.max(0, player.health / player.maxHealth);
      hpFill.style.transform = `scaleX(${hp})`;
      fullFor = hp >= 0.999 ? fullFor + dt : 0;
      hpEl.style.opacity = fullFor > 3 ? "0.65" : "1";
      hpFill.style.filter = hp < 0.3 ? "brightness(1.4) saturate(1.2)" : "";
    }
    const st = Math.max(0, ps.stamina / ps.maxStamina);
    stFill.style.transform = `scaleX(${st})`;
    stEl.style.opacity = st > 0.995 ? "0" : "1";
    stEl.classList.toggle("spent", st < 0.28);

    // crosshair: the side ticks close in as the bow is drawn
    crossEl.style.opacity = alive ? "1" : "0";
    const draw = ws.weapon === "bow" && ws.drawing ? ws.drawT : 0;
    crossEl.style.setProperty("--gap", (11 - draw * 6).toFixed(2) + "px");
    crossEl.classList.toggle("full", draw >= 1);

    if (ws.hint !== lastHint) {
      lastHint = ws.hint;
      if (ws.hint) hintEl.textContent = ws.hint;
      hintEl.classList.toggle("show", !!ws.hint);
    }

    // damage vignette + low-health pulse
    damageFlash = Math.max(0, damageFlash - dt * 1.3);
    let low = 0;
    if (player && alive) {
      const hp = player.health / player.maxHealth;
      if (hp < 0.35)
        low =
          ((0.35 - hp) / 0.35) *
          (0.55 + 0.45 * Math.sin(hudClock * (4 + (0.35 - hp) * 10)));
    }
    if (!alive) low = 0.85;
    const v = Math.min(1, Math.max(damageFlash, low));
    vignette.style.opacity = v.toFixed(3);
    flash.style.opacity = (damageFlash * damageFlash * 0.6).toFixed(3);

    // the world loses its colour as health runs out
    const hpNow = player ? player.health / player.maxHealth : 1;
    const drain = Math.max(0, Math.min(1, (0.35 - hpNow) / 0.35));
    const filter = drain > 0 ? `saturate(${(1 - drain * 0.7).toFixed(2)})` : "";
    if (filter !== lastFilter) {
      lastFilter = filter;
      ctx.renderer.domElement.style.filter = filter;
    }
  }

  return { update };
}
