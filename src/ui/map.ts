import type { GameContext } from "../core/types";
import type { GameEvents } from "../core/events";
import { playerStatus as ps } from "../player/status";
import { noise, tone } from "../player/audio";
import { PEOPLE } from "../villagers/roster";
import { pondPoint, pondQ } from "../world/ground/ground";
import { RIVER_LINE, riverAt } from "../world/ground/riverShape";
import {
  BRIDGE,
  CROP_FIELD,
  HOUSES,
  MILL,
  PASTURE,
  PLAY_HALF,
  POND,
  SQUARE,
} from "../world/layout";
import {
  GRAVES,
  INK,
  makeMarks,
  makeRim,
  paintGround,
  type Mark,
  type Marks,
} from "./mapArt";
import { Route } from "./mapRoute";
import { key } from "./menu";

/** The small map in the corner, and the full one on T. */

/** Metres from the player to the side of the small map, walking and running. */
const RANGE = 45;
const RANGE_RUN = 58;
/** The player stands a little below the middle: more is seen of what lies ahead. */
const LEAD = 0.2;
/** The dead are only known when they are near (m). */
const NEAR = 35;
/** Shortest time between two drawings of the small map: every frame at 60 Hz, or turning stutters. */
const RATE = 1 / 75;
const SMALL = { half: 205, ppm: 4 };
const LARGE = { half: 168, ppm: 7.5 };

type HudState = GameEvents["villagers-changed"]["list"][number]["state"];

const LEGEND: [Mark, string][] = [
  ["me", "You"],
  ["flag", "Your mark"],
  ["soul", "Villager"],
  ["late", "Still out after the bell"],
  ["arrows", "Tomas, arrows"],
  ["heal", "Marta, treats wounds"],
  ["flower", "Owalis, flower charm"],
  ["home", "Home with people in it"],
  ["empty", "Empty home"],
  ["raid", "Home under attack"],
  ["lost", "Lost home"],
  ["dead", "The dead, when near"],
  ["drop", "Nearest water"],
];

export const MAP_HTML = `<canvas id="vod-map"></canvas>`;
export const CHART_HTML = `
  <div id="vod-chart">
    <canvas></canvas>
    <div class="side">
      <h2>The village</h2>
      <div class="vod-rule"></div>
      <div class="signs">${LEGEND.map(([m, t]) => `<canvas data-m="${m}"></canvas><span>${t}</span>`).join("")}</div>
      <div class="foot"><p>${key("Click")}Set or remove your mark</p><p>${key("Drag")}Move ${key("Wheel")}Zoom</p><p>${key("T")}Close</p></div>
    </div>
    <i class="hand"></i>
  </div>
  <div id="vod-goon"><span>Click or press a key to go on</span></div>`;

/** Icon of whoever has something to give. */
const GIVES: Record<string, Mark> = {
  Fletcher: "arrows",
  Healer: "heal",
  Lamplighter: "flower",
};

const byHome = (home: number) =>
  PEOPLE.filter((p) => p.home === home)
    .map((p) => p.name)
    .join(" and ");

interface Name {
  text: string;
  x: number;
  z: number;
  /** Size in rem, turn in radians. */
  size: number;
  turn?: number;
  water?: boolean;
}
const riverName = (x: number): Name => {
  const s = RIVER_LINE.reduce((a, b) =>
    Math.abs(b.x - x) < Math.abs(a.x - x) ? b : a,
  );
  const off = s.half + 5;
  return {
    text: "River",
    x: s.x + s.dz * off,
    z: s.z - s.dx * off,
    size: 2.1,
    turn: Math.atan2(s.dz, s.dx),
    water: true,
  };
};
const middle = (r: { x0: number; x1: number; z0: number; z1: number }) => ({
  x: (r.x0 + r.x1) / 2,
  z: (r.z0 + r.z1) / 2,
});
const NAMES: Name[] = [
  riverName(-112),
  riverName(84),
  { text: "Pond", x: POND.x, z: POND.z, size: 2.1, water: true },
  { text: "Bridge", x: BRIDGE.x - 13, z: BRIDGE.z + 11, size: 1.6 },
  { text: "Mill", x: MILL.x + 10, z: MILL.z - 4, size: 1.6 },
  { text: "Square", x: SQUARE.x - 21, z: SQUARE.z + 5, size: 1.4 },
  { text: "Pasture", ...middle(PASTURE), size: 2.1 },
  { text: "Field", ...middle(CROP_FIELD), size: 2.1 },
  { text: "Graves", x: GRAVES.x + 4, z: GRAVES.z + 8, size: 1.25 },
  { text: "Forest", x: -122, z: -8, size: 2.3 },
  { text: "Forest", x: 124, z: -4, size: 2.3 },
  { text: "Forest", x: 40, z: -122, size: 2.3 },
  { text: "Forest", x: -44, z: 122, size: 2.3 },
  ...HOUSES.map((h, i) => ({
    text:
      byHome(i) ||
      (h.style === "barn" ? "Barn" : h.style === "shed" ? "Shed" : ""),
    x: h.style === "barn" ? h.x + 17 : h.x,
    z: h.style === "barn" ? h.z : h.z + 9,
    size: 1.25,
  })).filter((n) => n.text),
];

const rustle = () =>
  noise({ type: "bandpass", freq: 3200, q: 0.6, dur: 0.16, gain: 0.07 });
const scratch = () => {
  noise({ type: "bandpass", freq: 2100, q: 1.4, dur: 0.07, gain: 0.09 });
  tone({ freq: 170, freqEnd: 90, dur: 0.08, gain: 0.08 });
};
const clamp = (v: number, lo: number, hi: number) =>
  v < lo ? lo : v > hi ? hi : v;

export function createMap(ctx: GameContext, wrap: HTMLElement) {
  const $ = (s: string) => wrap.querySelector(s) as HTMLElement;
  const small = $("#vod-map") as HTMLCanvasElement;
  const chartEl = $("#vod-chart");
  const chart = chartEl.querySelector("canvas") as HTMLCanvasElement;
  const handEl = $("#vod-chart .hand");
  const goOnEl = $("#vod-goon");
  const c = small.getContext("2d")!;
  const g = chart.getContext("2d")!;
  const dom = ctx.renderer.domElement;

  let ground: HTMLCanvasElement | null = null;
  let page: HTMLCanvasElement | null = null;
  let route: Route | null = null;
  let marks!: Marks;
  let big!: Marks;
  let rim!: ReturnType<typeof makeRim>;
  let unit = 0; // device pixels per rem
  let dpr = 1;
  let size = 0;
  let R = 0;

  // ------------------------------------------------------------ what is known
  let now = 0;
  let heading = 0;
  let range = RANGE;
  const goal = { on: false, x: 0, z: 0, reach: 5 };
  const water = { x: 0, z: 0, d: Infinity };
  const homes = HOUSES.map((h, i) => ({
    x: h.x,
    z: h.z,
    i,
    lives: PEOPLE.some((p) => p.home === i),
    look: "home" as Mark,
    /** Icons of people indoors, set side by side. */
    guests: 0,
  }));
  const states = new Map<string, HudState>();
  ctx.events.on("villagers-changed", ({ list }) => {
    for (const p of list) states.set(p.name, p.state);
    learn();
  });
  ctx.events.on("player-died", () => {
    if (open) close();
  });

  const shore: { x: number; z: number }[] = [];
  for (let i = 0; i < 40; i++) {
    const o = { x: 0, z: 0 };
    pondPoint((i / 40) * Math.PI * 2, 1, o);
    shore.push(o);
  }

  /** Slow facts, a few times a second. */
  function learn() {
    const people = ctx.villagers?.people;
    for (const h of homes) {
      if (!h.lives) continue;
      let inside = 0;
      let own = 0;
      let raid = false;
      let broken = false;
      if (people)
        for (const v of people) {
          if (v.who.home === h.i) {
            if (v.own.broken) broken = true;
            if (v.alive) own++;
          }
          if (!v.alive || v.state !== "inside" || v.door.house !== h.i)
            continue;
          inside++;
          if (states.get(v.who.name) === "attacked") raid = true;
        }
      h.look = raid
        ? "raid"
        : broken || (people && !own && !inside)
          ? "lost"
          : inside
            ? "home"
            : "empty";
    }
    const p = ctx.player?.position;
    if (!p) return;
    water.d = Infinity;
    const near = (x: number, z: number, less: number) => {
      const d = Math.hypot(x - p.x, z - p.z) - less;
      if (d >= water.d) return;
      water.d = d;
      water.x = x;
      water.z = z;
    };
    for (let i = 0; i < RIVER_LINE.length; i += 3) {
      const s = RIVER_LINE[i]!;
      if (Math.abs(s.x) < PLAY_HALF) near(s.x, s.z, s.half);
    }
    for (const s of shore) near(s.x, s.z, 0);
    if (goal.on) {
      if (Math.hypot(goal.x - p.x, goal.z - p.z) < goal.reach) {
        goal.on = false;
        scratch();
      } else route?.follow(p.x, p.z);
    }
  }

  function setGoal(x: number, z: number) {
    goal.on = true;
    goal.x = x;
    goal.z = z;
    // nobody can stand in the middle of the pond
    goal.reach = pondQ(x, z) < 1 || (riverAt(x, z)?.q ?? 9) < 1 ? 13 : 5;
    route?.aim(x, z);
    const p = ctx.player.position;
    route?.follow(p.x, p.z);
  }

  // ------------------------------------------------------------ getting ready
  function fit() {
    dpr = Math.min(2, devicePixelRatio);
    unit = parseFloat(getComputedStyle(document.documentElement).fontSize);
    unit *= dpr;
    size = Math.round(18 * unit);
    R = 8.1 * unit;
    small.width = small.height = size;
    marks = makeMarks(unit);
    big = makeMarks(unit, 1.12);
    rim = makeRim(size, R);
    chart.width = Math.round(innerWidth * dpr);
    chart.height = Math.round(innerHeight * dpr);
    for (const el of chartEl.querySelectorAll<HTMLCanvasElement>(
      ".signs canvas",
    )) {
      const m = big[el.dataset.m as Mark];
      el.width = el.height = Math.round(2.6 * unit);
      const y = el.dataset.m === "flag" ? 0.45 * unit : 0;
      el.getContext("2d")!.drawImage(
        m,
        (el.width - m.width) / 2,
        (el.height - m.height) / 2 + y,
      );
    }
    due = 0;
  }
  let due = 0;
  /** What the maps cost, for tests (ms). */
  const cost = { ms: 0, n: 0, worst: 0, load: 0 };
  addEventListener("resize", fit);
  void document.fonts.load(`20px "Vod Woodcut"`).then(fit, () => {});
  fit();
  // the real trees and fences are in place by now, and the loading screen is still up
  ctx.events.on("game-start", () => {
    const began = performance.now();
    const all = ctx.collision.all;
    ground = paintGround(SMALL.half, SMALL.ppm, true, all);
    page = paintGround(LARGE.half, LARGE.ppm, false, all);
    route = new Route(ctx.collision);
    cost.load = performance.now() - began;
  });

  // ------------------------------------------------------------ marks on either map
  /** Set before marks are laid: world to screen. */
  const view = { a: 1, b: 0, x: 0, y: 0 };
  let ink = c;
  let set!: Marks;
  /** The small map's round window; 0 on the full map. */
  let bound = 0;
  const at = { x: 0, y: 0, out: false };

  function place(x: number, z: number) {
    const dx = x - ctx.player.position.x;
    const dz = z - ctx.player.position.z;
    at.x = view.x + dx * view.a - dz * view.b;
    at.y = view.y + dx * view.b + dz * view.a;
    at.out = false;
    if (bound) {
      const u = at.x - size / 2;
      const v = at.y - size / 2;
      at.out = u * u + v * v > bound * bound;
    }
  }
  /** Slides a place outside the window to its rim, along the line from the player. */
  function hold() {
    if (!at.out) return;
    const px = view.x - size / 2;
    const py = view.y - size / 2;
    const dx = at.x - view.x;
    const dy = at.y - view.y;
    const a = dx * dx + dy * dy;
    const b = px * dx + py * dy;
    const k = px * px + py * py - bound * bound;
    const t = (-b + Math.sqrt(Math.max(0, b * b - a * k))) / a;
    at.x = view.x + dx * t;
    at.y = view.y + dy * t;
  }
  function stamp(m: Mark, dx = 0, dy = 0, grow = 1) {
    const s = set[m];
    const w = s.width * grow;
    ink.drawImage(s, at.x + dx - w / 2, at.y + dy - w / 2, w, w);
  }
  const zombie = (d: { alive: boolean; root: { position: Vec } }) => {
    if (!d.alive || !("prey" in d)) return;
    const q = d.root.position;
    const p = ctx.player.position;
    const dx = q.x - p.x;
    const dz = q.z - p.z;
    if (dx * dx + dz * dz > NEAR * NEAR) return;
    place(q.x, q.z);
    if (!at.out) stamp("dead");
  };
  type Vec = { x: number; z: number };

  function layMarks() {
    const beat = 0.5 + 0.5 * Math.sin(now * 9);
    if (goal.on && route) {
      const dots = route.dots;
      for (let i = 0; i < route.count; i++) {
        place(dots[i * 2]!, dots[i * 2 + 1]!);
        if (!at.out) stamp("dot");
      }
    }
    for (let i = 0; i < homes.length; i++) {
      const h = homes[i]!;
      h.guests = 0;
      if (!h.lives) continue;
      place(h.x, h.z);
      if (h.look === "raid") {
        hold();
        stamp(beat > 0.42 ? "raid" : "home", 0, 0, 1 + beat * 0.3);
      } else if (!at.out) stamp(h.look);
    }
    const people = ctx.villagers?.people;
    if (people)
      for (let i = 0; i < people.length; i++) {
        const v = people[i]!;
        if (!v.alive) continue;
        const gift = GIVES[v.who.job];
        if (v.state === "inside") {
          // whoever has something to give is worth finding behind the door too
          if (!gift) continue;
          const h = homes[v.door.house]!;
          place(h.x, h.z);
          if (!at.out)
            stamp(gift, (1.05 + h.guests++ * 1.5) * unit, -0.85 * unit, 0.85);
          continue;
        }
        const s = states.get(v.who.name);
        place(v.position.x, v.position.z);
        if (s === "straggler" || s === "attacked") {
          hold();
          stamp(s === "attacked" ? "hurt" : "late", 0, 0, 1 + beat * 0.18);
          if (gift && !at.out) stamp(gift, 1.2 * unit, -0.8 * unit, 0.8);
        } else if (!at.out) stamp(gift ?? "soul");
      }
    ctx.damageables.forEach(zombie);
    if (goal.on) {
      place(goal.x, goal.z);
      hold();
      stamp("flag");
    }
  }

  // ------------------------------------------------------------ the small map
  function drawSmall() {
    const p = ctx.player.position;
    const k = R / range;
    const cos = Math.cos(heading) * k;
    const sin = -Math.sin(heading) * k;
    const mid = size / 2;
    view.a = cos;
    view.b = sin;
    view.x = mid;
    view.y = mid + R * LEAD;
    ink = c;
    set = marks;
    bound = R * 0.89;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.globalCompositeOperation = "copy";
    c.drawImage(rim.mask, 0, 0);
    c.globalCompositeOperation = "source-in";
    const s = 1 / SMALL.ppm;
    c.setTransform(
      cos * s,
      sin * s,
      -sin * s,
      cos * s,
      view.x - (p.x + SMALL.half) * cos + (p.z + SMALL.half) * sin,
      view.y - (p.x + SMALL.half) * sin - (p.z + SMALL.half) * cos,
    );
    c.drawImage(ground!, 0, 0);
    c.setTransform(1, 0, 0, 1, 0, 0);
    // paper is not a lamp: at night it dims, the marks on it do not
    const night = ctx.time?.nightFactor ?? 0;
    c.globalCompositeOperation = "source-atop";
    c.globalAlpha = 0.06 + night * 0.4;
    c.fillStyle = "#0c0d16";
    c.fillRect(0, 0, size, size);
    c.globalAlpha = 1;
    c.globalCompositeOperation = "source-over";
    c.drawImage(rim.rim, 0, 0);

    place(p.x, p.z - 1000);
    hold();
    stamp("north");
    if (water.d < Infinity) {
      place(water.x, water.z);
      if (at.out) {
        hold();
        stamp("drop");
      }
    }
    layMarks();
    place(p.x, p.z);
    stamp("me");
  }

  // ------------------------------------------------------------ the full map
  let open = false;
  /** Closed with Esc: the browser has let go of the mouse, the game waits for a key. */
  let waiting = false;
  let away = false;
  const eye = { x: 0, z: 0, zoom: 1 };
  const cur = { x: 0, y: 0, down: false, moved: 0 };

  /** Device pixels per metre when the whole place fits the screen. */
  const base = () => chart.height / (PLAY_HALF * 2 + 16);
  /** Middle of the picture: the page lies to the right of the legend. */
  const midX = () =>
    Math.max(chart.width / 2, chart.width - LARGE.half * base() - 1.5 * unit);

  const limit = () => {
    const free =
      PLAY_HALF * (1 - 1 / eye.zoom) + 25 * Math.min(1, eye.zoom - 1);
    eye.x = clamp(eye.x, -free, free);
    eye.z = clamp(eye.z, -free, free);
  };

  function show() {
    if (open || !page || !ctx.playing || !ctx.player?.alive) return;
    open = true;
    // the frame loop stands still while nobody is playing
    ctx.playing = false;
    eye.x = eye.z = 0;
    eye.zoom = 1;
    cur.x = midX() / dpr;
    cur.y = innerHeight * 0.68;
    cur.down = false;
    learn();
    chartEl.classList.add("show");
    small.classList.add("away");
    rustle();
    drawChart();
  }
  function close() {
    open = false;
    chartEl.classList.remove("show");
    small.classList.remove("away");
    ctx.playing =
      document.pointerLockElement === dom && ctx.player.alive !== false;
    due = 0;
    rustle();
  }
  function setWaiting(on: boolean) {
    waiting = on;
    goOnEl.classList.toggle("show", on);
  }

  function name(n: Name) {
    place(n.x, n.z);
    const grow = 0.86 + 0.14 * eye.zoom;
    g.save();
    g.translate(at.x, at.y);
    if (n.turn) g.rotate(n.turn);
    g.font = `${(n.size * unit * grow).toFixed(1)}px "Vod Woodcut", Georgia, serif`;
    g.strokeText(n.text, 0, 0);
    g.fillStyle = n.water ? "#12333f" : INK;
    g.fillText(n.text, 0, 0);
    g.restore();
  }

  function drawChart() {
    const p = ctx.player.position;
    const k = base() * eye.zoom;
    const ox = midX() - eye.x * k;
    const oy = chart.height / 2 - eye.z * k;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = "#0f0b08";
    g.fillRect(0, 0, chart.width, chart.height);
    g.imageSmoothingQuality = "high";
    const w = LARGE.half * 2 * k;
    g.drawImage(page!, ox - LARGE.half * k, oy - LARGE.half * k, w, w);
    const night = ctx.time?.nightFactor ?? 0;
    g.fillStyle = `rgba(12,12,20,${(night * 0.26).toFixed(2)})`;
    g.fillRect(0, 0, chart.width, chart.height);
    view.a = k;
    view.b = 0;
    view.x = ox + p.x * k;
    view.y = oy + p.z * k;
    ink = g;
    set = big;
    bound = 0;
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.lineJoin = "round";
    g.lineWidth = 0.42 * unit;
    g.strokeStyle = "rgba(222,202,156,.82)";
    for (const n of NAMES) name(n);
    layMarks();
    g.save();
    g.translate(view.x, view.y);
    g.rotate(heading);
    at.x = at.y = 0;
    stamp("me", 0, 0, 1.25);
    g.restore();
    handEl.style.transform = `translate(${cur.x.toFixed(1)}px,${cur.y.toFixed(1)}px)`;
  }

  const under = () => {
    const k = base() * eye.zoom;
    return {
      x: (cur.x * dpr - midX()) / k + eye.x,
      z: (cur.y * dpr - chart.height / 2) / k + eye.z,
      k,
    };
  };

  function press() {
    const u = under();
    const f = (9 * dpr) / u.k + (0.9 * unit) / u.k;
    if (goal.on && Math.hypot(u.x - goal.x, u.z - goal.z) < f) goal.on = false;
    else if (Math.max(Math.abs(u.x), Math.abs(u.z)) < PLAY_HALF)
      setGoal(u.x, u.z);
    else return;
    scratch();
  }

  // ------------------------------------------------------------ input
  /** Heard before everybody else, so that nothing typed over the map reaches the game. */
  addEventListener(
    "keydown",
    (e) => {
      if (open) {
        if (/^F\d+$/.test(e.code)) return;
        e.stopImmediatePropagation();
        if (!(e.ctrlKey && e.code === "KeyR")) e.preventDefault();
        if ((e.code === "KeyT" && !e.repeat) || e.code === "Escape") close();
      } else if (waiting) {
        if (e.code === "Escape") setWaiting(false);
        else takeMouse();
      } else if (
        e.code === "KeyT" &&
        !e.repeat &&
        !e.ctrlKey &&
        !e.altKey &&
        !e.metaKey
      )
        show();
    },
    { capture: true },
  );
  addEventListener("mousemove", (e) => {
    if (!open) return;
    cur.x = clamp(cur.x + e.movementX, 0, innerWidth - 4);
    cur.y = clamp(cur.y + e.movementY, 0, innerHeight - 4);
    if (!cur.down) return;
    cur.moved += Math.abs(e.movementX) + Math.abs(e.movementY);
    if (cur.moved < 6) return;
    const k = (base() * eye.zoom) / dpr;
    eye.x -= e.movementX / k;
    eye.z -= e.movementY / k;
    limit();
  });
  addEventListener("mousedown", (e) => {
    if (!open || e.button !== 0) return;
    cur.down = true;
    cur.moved = 0;
  });
  addEventListener("mouseup", (e) => {
    if (e.button !== 0 || !cur.down) return;
    cur.down = false;
    if (open && cur.moved < 6) press();
  });
  addEventListener(
    "wheel",
    (e) => {
      if (!open) return;
      const was = under();
      const step = e.deltaMode ? e.deltaY * 33 : e.deltaY;
      eye.zoom = clamp(eye.zoom * Math.exp(-step * 0.0016), 1, 5);
      const is = under();
      eye.x += was.x - is.x;
      eye.z += was.z - is.z;
      limit();
    },
    { passive: true },
  );

  // Esc cannot be kept from the browser: it frees the mouse, and refuses to give it back for
  // about a second. So the map closes, the game stays still, and the next key or click goes on.
  let askUntil = 0;
  function takeMouse() {
    askUntil = performance.now() + 2500;
    ask();
  }
  function ask() {
    if (!waiting || document.pointerLockElement) return;
    try {
      const r = dom.requestPointerLock() as unknown as Promise<void> | void;
      r?.catch?.(() => {});
    } catch {
      /* asked again below */
    }
  }
  addEventListener("mousedown", () => {
    if (waiting) askUntil = performance.now() + 2500;
  });
  document.addEventListener("pointerlockerror", () => {
    if (waiting && performance.now() < askUntil) setTimeout(ask, 250);
  });
  addEventListener("blur", () => {
    away = true;
    if (waiting) setWaiting(false);
  });
  addEventListener("focus", () => (away = false));
  document.addEventListener("pointerlockchange", () => {
    if (document.pointerLockElement) return setWaiting(false);
    if (!open) return;
    close();
    // a lost window is an ordinary pause
    if (!away && ctx.player.alive) setWaiting(true);
  });

  // ------------------------------------------------------------ every frame
  let learnAt = 0;
  function update(dt: number, shown: boolean) {
    if (!ground || !ctx.player || !(shown || open)) return;
    now += dt;
    const f = ctx.player.forward;
    if (f.x * f.x + f.z * f.z > 1e-4) heading = Math.atan2(f.x, -f.z);
    if (open) return drawChart();
    due -= dt;
    if (due > 0) return;
    const began = performance.now();
    due = Math.max(due + RATE, 0);
    if (now >= learnAt) {
      learnAt = now + 0.3;
      learn();
    }
    range += ((ps.sprinting ? RANGE_RUN : RANGE) - range) * 0.05;
    drawSmall();
    const t = performance.now() - began;
    cost.ms += t;
    cost.n++;
    if (t > cost.worst) cost.worst = t;
  }

  return {
    update,
    cost,
    get open() {
      return open;
    },
    get waiting() {
      return waiting;
    },
  };
}
