import * as THREE from "three";
import type { GameContext, System } from "../core/types";
import { DUSK_LENGTH } from "../core/config";
import { playerStatus as ps, weaponStatus as ws } from "../player/status";
import { createFolk, FOLK_HTML, NEWS_HTML } from "./folk";
import { CHART_HTML, createMap, MAP_HTML } from "./map";
import { createMenu, key, MENU_HTML } from "./menu";
import { noise, tone } from "../player/audio";

const ART = "/assets/ui/";
const REDUCED = matchMedia("(prefers-reduced-motion: reduce)").matches;
const DEBUG = new URLSearchParams(location.search).has("debug");

const JAW = `<svg class="jaw" viewBox="0 0 18 44" fill="none" stroke-linecap="round"><path d="M14 3C6 10 4 16 4 22s2 12 10 19" stroke="#050403" stroke-opacity=".7" stroke-width="6"/><path d="M14 3C6 10 4 16 4 22s2 12 10 19" stroke="var(--bone)" stroke-width="2.6"/><path d="M4 22h5" stroke="var(--bone)" stroke-width="2.6"/></svg>`;
const HIT = `<svg id="vod-hit" viewBox="0 0 64 64" stroke-linecap="round"><g stroke="#050403" stroke-opacity=".7" stroke-width="7"><path d="M13 11l10 11M52 12L41 23M12 53l11-12M52 51L42 41"/></g><g stroke="currentColor" stroke-width="3.4"><path d="M13 11l10 11M52 12L41 23M12 53l11-12M52 51L42 41"/></g></svg>`;

const HUD_HTML = `
  <div class="vod-gore a"></div><div class="vod-gore b"></div><div id="vod-shade"></div>
  <div class="vod-wound"><i></i></div><div class="vod-wound"><i></i></div><div class="vod-wound"><i></i></div>
  <div id="vod-warm"></div>
  <div id="vod-hud">
    <div id="vod-dial" class="fades">
      <div class="arc"></div>
      <div class="sky"><div class="orbit"><i></i></div></div>
      <div class="roofs"></div>
    </div>
    ${FOLK_HTML}
    ${NEWS_HTML}
    <div id="vod-wave"><b></b><span></span></div>
    <div id="vod-feed"></div>
    <div id="vod-title"><div class="bg"></div><div class="t"></div><div class="s"></div><div class="k"></div></div>
    <div id="vod-hint"></div>
    <div id="vod-vitals">
      <div id="vod-st" class="fades"><span><i></i></span></div>
      <div id="vod-hp" class="fades"><canvas></canvas></div>
    </div>
    <div id="vod-arms" class="fades">
      <div class="vod-weapon bow on"></div>
      <div class="vod-weapon knife"></div>
      <div id="vod-quiver"><span id="vod-arrows">0</span><canvas></canvas></div>
    </div>
    ${MAP_HTML}
    <div id="vod-aim"><div class="tug">${JAW}${JAW}<div class="dot"></div></div>${HIT}<div id="vod-skull"><i></i>Headshot</div></div>
  </div>
  <div id="vod-air"><i class="f1"></i><i class="f2"></i><i class="a1"></i><i class="a2"></i></div>
  ${CHART_HTML}
`;

/** Where the camera stands for the title picture. */
const STAGE = { x: 6, z: 16, y: 1.35, yaw: 0.12, pitch: 0.03, fov: 52 };

/** What a zombie carries beyond the shared contract; cows have no `kind`. */
type Screen = "loading" | "start" | "hud" | "pause" | "death";

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const rem = () =>
  parseFloat(getComputedStyle(document.documentElement).fontSize);
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function clock(sec: number): string {
  sec = Math.max(0, Math.ceil(sec));
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
}

/** Writes a style only when the rounded value moved. */
function styler(el: HTMLElement | SVGElement, prop: "opacity" | "transform") {
  let last = "";
  return (v: string) => {
    if (v !== last) el.style[prop] = last = v;
  };
}
const fader = (el: HTMLElement | SVGElement) => {
  const set = styler(el, "opacity");
  return (v: number) => set((Math.round(v * 100) / 100).toString());
};

/** Appears at once, leaves slowly. */
const lamp = (el: HTMLElement) => {
  const set = fader(el);
  let last = 0;
  return (v: number) => {
    if (v === last) return;
    el.classList.toggle("lit", v > last);
    set((last = v));
  };
};

/** Restarts a one-shot CSS animation. */
function replay(el: Element, cls = "play") {
  for (const a of el.getAnimations({ subtree: true })) {
    if ((a as CSSAnimation).animationName) a.cancel();
  }
  el.classList.remove(cls);
  requestAnimationFrame(() => el.classList.add(cls));
}

function picture(name: string, onload: () => void) {
  const im = new Image();
  im.onload = onload;
  im.src = ART + name;
  return im;
}

export interface Hud extends System {
  /** The full map hides the whole view: nothing behind it needs drawing. */
  readonly covers: boolean;
}

export async function createHud(ctx: GameContext): Promise<Hud> {
  const wrap = document.createElement("div");
  wrap.innerHTML = HUD_HTML + MENU_HTML + `<div id="vod-curtain"></div>`;
  ctx.uiRoot.appendChild(wrap);
  const menu = createMenu(ctx, wrap);
  const $ = menu.$;
  const folk = createFolk(wrap);
  const map = createMap(ctx, wrap);
  if (DEBUG) Object.assign(window, { __map: map });

  const hudEl = $("vod-hud");
  const airEl = $("vod-air");
  const hpEl = $("vod-hp");
  const stEl = $("vod-st");
  const armsEl = $("vod-arms");
  const dialEl = $("vod-dial");
  const hintEl = $("vod-hint");
  const titleEl = $("vod-title");
  const waveEl = $("vod-wave");
  const feedEl = $("vod-feed");
  const aimEl = $("vod-aim");
  const hitEl = wrap.querySelector("#vod-hit") as SVGElement;
  const skullEl = $("vod-skull");
  const quiverEl = $("vod-quiver");
  const arrowsEl = $("vod-arrows");
  const q = (s: string) => wrap.querySelector(s) as HTMLElement;

  const setHpFade = lamp(hpEl);
  const setStFade = lamp(stEl);
  const setArmsFade = lamp(armsEl);
  const setDialFade = lamp(dialEl);
  const setAimFade = fader(aimEl);
  const setGoreA = fader(q(".vod-gore.a"));
  const setGoreB = fader(q(".vod-gore.b"));
  const setShade = fader($("vod-shade"));
  const stSpan = stEl.firstElementChild as HTMLElement;
  const setStX = styler(stSpan, "transform");
  const setStIn = styler(stSpan.firstElementChild as HTMLElement, "transform");
  const setOrbit = styler(q(".orbit"), "transform");
  const setMoon = styler(q(".orbit i"), "transform");
  const jaws = [...wrap.querySelectorAll<SVGElement>(".jaw")];
  const setJaw = jaws.map((j) => styler(j, "transform"));
  const setJawFade = jaws.map((j) => fader(j));

  // Files are asked for in stages, so measure against the count of the last visit.
  const TOTAL_KEY = "vod.files";
  let expected = 150;
  try {
    expected = Number(localStorage.getItem(TOTAL_KEY)) || expected;
  } catch {
    /* storage unavailable */
  }
  let files = 0;
  ctx.assets.onProgress = (done, total) => {
    files = total;
    menu.progress(Math.min(0.97, done / Math.max(total, expected)));
  };

  // -------------------------------------------------------------- state
  let started = false;
  let everLocked = false;
  let screen: Screen = "loading";
  let deathAt = -1;
  let now = 0;
  let quiet = false;
  const stats = { kills: 0, heads: 0, nights: 0, time: 0 };
  let nightKills = 0;
  let nightHeads = 0;

  // -------------------------------------------------------------- health: a pull of blood that wears away
  const hpCanvas = hpEl.firstElementChild as HTMLCanvasElement;
  const hpCtx = hpCanvas.getContext("2d")!;
  hpCanvas.width = 640;
  hpCanvas.height = 88;
  /** Same stroke in pale bone: what the last blow took. */
  const pale = document.createElement("canvas");
  const cut = document.createElement("canvas");
  pale.width = cut.width = 640;
  pale.height = cut.height = 88;
  {
    const c = cut.getContext("2d")!;
    let e = 10;
    for (let y = 0; y < 88; y++) {
      if (y % 2 === 0) e = clamp01(e / 30 + (Math.random() - 0.5) * 0.7) * 30;
      c.fillRect(e, y, 640, 1);
    }
  }
  let hpReady = false;
  const hpArt = picture("health.webp", () => {
    const c = pale.getContext("2d")!;
    c.drawImage(hpArt, 0, 0);
    c.globalCompositeOperation = "source-in";
    c.fillStyle = "#e8dcc0";
    c.fillRect(0, 0, 640, 88);
    hpReady = true;
    hpDrawn = -1;
  });
  let hpDrawn = -1;
  let ghost = 1;
  function drawHealth(hp: number) {
    const id = Math.round(hp * 250) * 1000 + Math.round(ghost * 250);
    if (!hpReady || id === hpDrawn) return;
    hpDrawn = id;
    const c = hpCtx;
    c.globalCompositeOperation = "source-over";
    c.clearRect(0, 0, 640, 88);
    const x = (v: number) => v * 612 - 6;
    if (hp <= 0) return;
    c.drawImage(hpArt, 0, 0);
    if (hp < 0.999) {
      c.globalCompositeOperation = "destination-out";
      c.drawImage(cut, x(hp), 0);
    }
    if (ghost > hp + 0.004) {
      const gx = x(ghost);
      c.globalCompositeOperation = "destination-over";
      c.drawImage(pale, 0, 0, gx, 88, 0, 0, gx, 88);
    }
  }

  // -------------------------------------------------------------- quiver: fletchings standing side by side
  const qCanvas = quiverEl.lastElementChild as HTMLCanvasElement;
  const qCtx = qCanvas.getContext("2d")!;
  let arrows = 0;
  const shaft = picture("shaft.webp", drawQuiver);
  function drawQuiver() {
    const u = rem() * Math.min(2, devicePixelRatio);
    const w = (qCanvas.width = Math.round(13 * u));
    const h = (qCanvas.height = Math.round(3.6 * u));
    if (!shaft.complete || !shaft.naturalWidth) return;
    const L = 5.4 * u;
    const W = L * (shaft.naturalWidth / shaft.naturalHeight);
    const gap = Math.min(0.56 * u, (w - W) / Math.max(1, arrows - 1));
    for (let i = arrows - 1; i >= 0; i--) {
      // each arrow keeps its own lean, so losing one does not reshuffle the rest
      const j = Math.sin(i * 12.9898) * 43758.5453;
      const r = j - Math.floor(j);
      qCtx.save();
      qCtx.translate(w - W / 2 - i * gap, 0.05 * u + r * 0.42 * u);
      qCtx.rotate(Math.PI + (r - 0.5) * 0.09);
      qCtx.globalAlpha = 0.78 + r * 0.22;
      qCtx.drawImage(shaft, -W / 2, -L, W, L);
      qCtx.restore();
    }
    const g = qCtx.createLinearGradient(0, h * 0.55, 0, h);
    g.addColorStop(0, "rgba(0,0,0,0)");
    g.addColorStop(1, "rgba(0,0,0,1)");
    qCtx.globalCompositeOperation = "destination-out";
    qCtx.fillStyle = g;
    qCtx.fillRect(0, 0, w, h);
    qCtx.globalCompositeOperation = "source-over";
  }
  addEventListener("resize", drawQuiver);

  // -------------------------------------------------------------- notices
  function announce(title: string, sub: string, kind = "", small = "") {
    titleEl.className = kind;
    (titleEl.children[1] as HTMLElement).textContent = title;
    (titleEl.children[2] as HTMLElement).textContent = sub;
    (titleEl.children[3] as HTMLElement).textContent = small;
    replay(titleEl);
  }

  let armsLit = 6;
  let dialLit = 8;
  const ev = ctx.events;
  ev.on("game-start", () => {
    started = true;
    menu.progress(1);
    try {
      localStorage.setItem(TOTAL_KEY, String(files));
    } catch {
      /* storage unavailable */
    }
  });
  ev.on("arrows-changed", ({ inQuiver }) => {
    if (inQuiver === arrows) return;
    arrows = inQuiver;
    arrowsEl.textContent = String(inQuiver);
    quiverEl.classList.toggle("low", inQuiver <= 5);
    replay(quiverEl, "bump");
    drawQuiver();
    armsLit = now + 5;
  });
  ev.on("weapon-changed", ({ weapon }) => {
    armsEl.classList.toggle("knife", weapon === "knife");
    q(".vod-weapon.bow").classList.toggle("on", weapon === "bow");
    q(".vod-weapon.knife").classList.toggle("on", weapon === "knife");
    armsLit = now + 5;
  });
  ev.on("phase-changed", ({ phase, nightNumber }) => {
    dialLit = now + 10;
    if (!started || quiet || ctx.player?.alive === false) return;
    if (phase === "night") {
      nightKills = nightHeads = 0;
      announce(
        `Night ${nightNumber}`,
        folk.any() ? "Keep them alive until dawn" : "Stay alive until dawn",
      );
    } else if (phase === "dusk") announce("Dusk", "They come with the dark");
    else if (phase === "day")
      announce(`Day ${nightNumber + 1}`, "Gather your arrows");
  });
  ev.on("night-survived", ({ nightNumber }) => {
    stats.nights++;
    if (quiet || ctx.player?.alive === false) return;
    const kills =
      nightKills === 0
        ? ""
        : `${nightKills} killed${nightHeads ? `, ${nightHeads} by headshot` : ""}`;
    // the people come first; the killing is a footnote
    if (folk.any())
      announce(
        "You see the dawn",
        `${folk.count()}. ${folk.lost()}.`,
        "dawn",
        kills,
      );
    else
      announce(
        "You see the dawn",
        `Night ${nightNumber} is over${kills && ", " + kills}`,
        "dawn",
      );
    replay($("vod-warm"));
  });
  ev.on("wave-started", ({ wave, count }) => {
    (waveEl.firstElementChild as HTMLElement).textContent = `Wave ${wave}`;
    (waveEl.lastElementChild as HTMLElement).textContent =
      count === 1 ? "One is coming" : `${count} are coming`;
    replay(waveEl);
  });

  ev.on("villagers-changed", ({ list }) => folk.changed(list));
  ev.on("notice", (n) => {
    if (!quiet && ctx.player?.alive !== false) folk.notice(n);
  });
  /** A dull double knock: something is wrong. */
  function alarm() {
    for (const delay of [0, 0.2]) {
      tone({ freq: 150, freqEnd: 72, dur: 0.22, gain: 0.2, delay });
      noise({ type: "lowpass", freq: 700, dur: 0.12, gain: 0.14, delay });
    }
  }

  function marker(kill: boolean) {
    hitEl.classList.toggle("kill", kill);
    replay(hitEl);
  }
  ev.on("zombie-killed", ({ headshot, kind }) => {
    stats.kills++;
    nightKills++;
    if (headshot) {
      stats.heads++;
      nightHeads++;
      replay(skullEl);
    }
    marker(true);
    const row = document.createElement("div");
    row.append(cap(kind), document.createElement("i"));
    if (headshot) row.className = "head";
    feedEl.appendChild(row);
    setTimeout(() => row.remove(), 4400);
    while (feedEl.childElementCount > 5) feedEl.firstElementChild?.remove();
  });

  // -------------------------------------------------------------- harm
  let flash = 0;
  const wounds = [...wrap.querySelectorAll<HTMLElement>(".vod-wound")].map(
    (el) => ({
      fade: fader(el),
      turn: styler(el, "transform"),
      from: new THREE.Vector3(),
      left: 0,
    }),
  );
  let nextWound = 0;
  ev.on("player-damaged", (hit) => {
    flash = Math.min(1, 0.5 + hit.amount / 40);
    if (!REDUCED) replay(hpEl, "shake");
    const w = wounds[nextWound++ % wounds.length];
    w.from.copy(hit.from);
    w.left = 1.5;
  });
  ev.on("player-died", () => {
    deathAt = now + 1.8;
    folk.hush();
    $("vod-s-nights").textContent = String(stats.nights);
    $("vod-s-kills").textContent = String(stats.kills);
    $("vod-s-heads").textContent = String(stats.heads);
    $("vod-s-time").textContent = clock(stats.time);
  });

  ev.on("zombie-hit", () => marker(false));

  // -------------------------------------------------------------- the village behind the start menu
  const cam = ctx.camera;
  const hidden: THREE.Object3D[] = [];
  let staged = false;
  let stageT = 0;
  let fov = cam.fov;
  function stage() {
    // Debug sessions keep the real time and view: scripts depend on them.
    if (staged || DEBUG || !ctx.time || ctx.time.timeScale !== 0) return;
    staged = true;
    fov = cam.fov;
    quiet = true;
    ctx.time.skipTo("dusk");
    ctx.time.phaseTime = ctx.time.phaseLength * 0.8;
    quiet = false;
  }
  function strike() {
    if (!staged) return;
    staged = false;
    quiet = true;
    ctx.time.skipTo("day");
    quiet = false;
    for (const o of hidden) o.visible = true;
    hidden.length = 0;
    cam.fov = fov;
    cam.updateProjectionMatrix();
    replay($("vod-curtain"), "lift");
    setTimeout(
      () =>
        announce(
          "Day 1",
          folk.any()
            ? "Keep the villagers alive until dawn"
            : "Learn the ground before dark",
        ),
      1500,
    );
  }
  ctx.beforeRender.push((dt) => {
    if (!staged) return;
    stageT += dt;
    // hands and bow stay out of the title picture
    for (const o of cam.children)
      if (o.visible && !(o as THREE.Light).isLight) {
        o.visible = false;
        hidden.push(o);
      }
    const s = REDUCED ? 0 : Math.sin(stageT * 0.07);
    const x = STAGE.x + s * 1.1;
    cam.position.set(x, 0, STAGE.z);
    cam.position.y =
      (ctx.terrain ? ctx.terrain.heightAt(x, STAGE.z) : 0) + STAGE.y;
    cam.rotation.set(STAGE.pitch, STAGE.yaw + s * 0.035, 0);
    if (cam.fov !== STAGE.fov) {
      cam.fov = STAGE.fov;
      cam.updateProjectionMatrix();
    }
    cam.updateMatrixWorld();
  });

  // -------------------------------------------------------------- update
  let fullFor = 9;
  let lastHint = "";
  let lastFilter = "";
  let lastTurn = 1e9;
  let dayLen = 200;
  let isNight = false;
  let isSoon = false;
  let isSpent = false;
  let isLow = false;
  let isFull = false;
  let hudShown = false;

  function setScreen(alive: boolean, locked: boolean) {
    let want: Screen;
    if (!started) want = "loading";
    else if (!alive) want = now >= deathAt ? "death" : "hud";
    else if (locked) want = "hud";
    else if (!everLocked) want = "start";
    else want = "pause";
    if (want === "start") stage();
    if (want === screen) return;
    screen = want;
    menu.show(want === "hud" ? null : want);
    airEl.classList.toggle("show", want !== "hud" && want !== "loading");
    if (want === "death") folk.drawDeath();
    if (want === "pause") {
      folk.drawPause();
      const t = ctx.time;
      const left = (t.phaseLength - t.phaseTime) / (t.timeScale || 1);
      $("vod-when").textContent =
        t.phase === "night"
          ? `Night ${t.nightNumber}, dawn in ${clock(left)}`
          : t.phase === "dawn"
            ? `Dawn after night ${t.nightNumber}`
            : `Day ${t.nightNumber + 1}, night falls in ${clock(left + (t.phase === "day" ? DUSK_LENGTH : 0))}`;
    }
  }

  function updateDial() {
    const t = ctx.time;
    if (!t) return;
    const left = t.phaseLength - t.phaseTime;
    let u: number;
    let soon = false;
    if (t.phase === "night") {
      u = t.phaseTime / t.phaseLength;
      soon = left < 20;
    } else if (t.phase === "dawn") u = (-0.14 * left) / t.phaseLength;
    else {
      const total = t.phase === "day" ? left + DUSK_LENGTH : left;
      if (t.phase === "day") dayLen = t.phaseLength + DUSK_LENGTH;
      u = 1 - total / dayLen;
      soon = total < 30;
    }
    // a hair past the rim at both ends, so the disc really sets
    const a = -52 + u * 122;
    if (Math.abs(a - lastTurn) > 0.05) {
      lastTurn = a;
      setOrbit(`rotate(${a.toFixed(2)}deg)`);
      setMoon(`rotate(${(-a).toFixed(2)}deg)`);
    }
    const night = t.phase === "night";
    if (night !== isNight) dialEl.classList.toggle("night", (isNight = night));
    if (soon !== isSoon) dialEl.classList.toggle("soon", (isSoon = soon));
    setDialFade(soon || now < dialLit ? 1 : 0.6);
  }

  function update(dt: number) {
    now += dt;
    // after the full map was closed with Esc the game waits, without the pause menu
    const locked = document.pointerLockElement != null || map.waiting;
    const player = ctx.player;
    const alive = !player || player.alive;
    if (locked && !everLocked) {
      everLocked = true;
      strike();
    }
    setScreen(alive, locked);
    const showHud = screen === "hud" && alive;
    if (showHud !== hudShown)
      hudEl.classList.toggle("show", (hudShown = showHud));
    if (screen === "loading" || !player) return;
    if (ctx.playing && alive) stats.time += dt;

    updateDial();
    map.update(dt, showHud);
    if (showHud && !map.open && folk.update(dt)?.tone === "bad") alarm();

    // health: hidden while whole, a pale trace shows what was just lost
    const hp = clamp01(player.health / player.maxHealth);
    fullFor = hp >= 0.999 ? fullFor + dt : 0;
    ghost = ghost > hp ? Math.max(hp, ghost - dt * 0.28) : hp;
    drawHealth(hp);
    setHpFade(fullFor > 3 ? 0 : 1);
    const low = hp < 0.35 && alive;
    if (low !== isLow) hpEl.classList.toggle("low", (isLow = low));

    const st = clamp01(ps.stamina / ps.maxStamina);
    const x = Math.round((st - 1) * 1000) / 10;
    setStX(`translateX(${x}%)`);
    setStIn(`translateX(${-x}%)`);
    setStFade(st > 0.995 ? 0 : 1);
    const spent = st < 0.28;
    if (spent !== isSpent) stEl.classList.toggle("spent", (isSpent = spent));

    // aim: two jaws close on the dot as the string comes back
    const draw = ws.weapon === "bow" && ws.drawing ? ws.drawT : 0;
    if (draw > 0) armsLit = now + 3;
    setArmsFade(now < armsLit ? 1 : 0.5);
    setAimFade(alive ? 1 : 0);
    const gap = 1.75 - draw * 1.15;
    setJaw[0](`translateX(${(-gap - 0.9).toFixed(2)}rem)`);
    setJaw[1](`translateX(${gap.toFixed(2)}rem) scaleX(-1)`);
    const jawA = draw > 0 ? 0.45 + draw * 0.55 : 0;
    setJawFade[0](jawA);
    setJawFade[1](jawA);
    const full = draw >= 1;
    if (full !== isFull) aimEl.classList.toggle("full", (isFull = full));

    if (ws.hint !== lastHint) {
      lastHint = ws.hint;
      if (ws.hint) {
        const m = /\[([^\]]+)\]/.exec(ws.hint);
        hintEl.innerHTML = m ? key("") : "";
        if (m) hintEl.firstElementChild!.textContent = m[1];
        hintEl.append(ws.hint.replace(/\s*\[[^\]]+\]\s*/, "").trim());
      }
      hintEl.classList.toggle("show", !!ws.hint);
    }

    // harm: blood thrown on the lens, and the side it came from
    flash = Math.max(0, flash - dt * 0.75);
    const danger = alive ? clamp01((0.38 - hp) / 0.38) : 1;
    const beat = REDUCED ? 0 : Math.sin(now * (5 + danger * 3)) * 0.12 * danger;
    const inPlay = screen === "hud" || screen === "pause";
    setGoreA(inPlay ? Math.min(1, flash * 1.1) : 0);
    setGoreB(danger > 0 && inPlay ? 0.35 + danger * 0.55 + beat : 0);
    setShade(
      inPlay ? clamp01(Math.max(flash * 0.75, danger * 0.85 + beat)) : 0,
    );
    for (const w of wounds) {
      if (w.left <= 0) continue;
      w.left -= dt;
      const dx = w.from.x - player.position.x;
      const dz = w.from.z - player.position.z;
      const f = player.forward;
      const a = Math.atan2(dz * f.x - dx * f.z, dx * f.x + dz * f.z);
      w.turn(`rotate(${((a * 180) / Math.PI).toFixed(1)}deg)`);
      w.fade(showHud ? clamp01(w.left / 0.7) : 0);
    }

    // the world loses its colour as health runs out
    const drain = Math.round(clamp01((0.35 - hp) / 0.35) * 14) / 20;
    const filter =
      screen === "pause"
        ? "brightness(0.55) saturate(0.45)"
        : drain > 0
          ? `saturate(${(1 - drain).toFixed(2)})`
          : "";
    if (filter !== lastFilter)
      ctx.renderer.domElement.style.filter = lastFilter = filter;
  }

  return {
    update,
    get covers() {
      return map.open;
    },
  };
}
