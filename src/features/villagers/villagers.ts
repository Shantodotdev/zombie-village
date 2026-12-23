import * as THREE from "three";
import type { GameContext, System } from "../../core/types";
import type { GameEvents } from "../../core/events";
import type { HouseDoor } from "../village/doors";
import type { Prey } from "../zombies/prey";
import type { Zombie } from "../zombies/zombie";
import { TUNE } from "../zombies/tuning";
import { houseLit } from "../village/house-mats";
import { sfx } from "../player/audio";
import { weaponStatus as ws } from "../player/status";
import { tend, untend } from "../village/lights";
import { lampLight } from "./iris";
import { loadBody, loadStandIn, loadTools } from "./models";
import { PEOPLE, settle, type Tool } from "./roster";
import { Graveyard } from "./graves";
import { LIFE, Villager, type World } from "./villager";

const RULE = {
  /** The bell rings this long before the sun starts to go (s). */
  bell: 24,
  /** Part of the day after which someone wanders off. */
  noon: 0.45,
  /** Escorted people run the last bit on their own (m). */
  release: 13,
  arrows: 10,
  /** A flower charm gives back this much health, so much of it a second, until dawn. */
  charm: 45,
  charmRate: 1.5,
  /** From this part of the day on, whoever has an evening round stays near the square. */
  late: 0.66,
  /** Doors take this much of a zombie's blow, people behind a broken one this much. */
  doorShare: 0.36,
  insideShare: 0.35,
  reach: 2.5,
  /** Mending a door: health per go, seconds between two, needs the doorstep clear. */
  mend: 80,
  mendEvery: 0.9,
};

type HudState = GameEvents["villagers-changed"]["list"][number]["state"];

export interface Villagers extends System {
  people: Villager[];
  /** Someone is walking behind the player. */
  readonly escorting: boolean;
  preyNear(x: number, z: number): Prey | null;
  /** A home with people in it, or null. */
  raidTarget(): Prey | null;
}

/** A barred door, and the people behind it once it is gone. */
class DoorPrey implements Prey {
  readonly isDoor = true;
  readonly position: THREE.Vector3;
  readonly out: THREE.Vector3;
  warned = -100;
  constructor(
    private ctx: GameContext,
    readonly door: HouseDoor,
    private indoors: (d: HouseDoor) => Villager[],
    private onBreak: (d: DoorPrey) => void,
    private onHit: (d: DoorPrey) => void,
    private runaway: (d: HouseDoor) => Prey | null,
  ) {
    this.out = door.out;
    this.position = door.spec.sill.clone().addScaledVector(door.out, 0.4);
    this.position.y = ctx.terrain.heightAt(this.position.x, this.position.z);
  }
  get valid(): boolean {
    return this.indoors(this.door).length > 0;
  }
  get field(): Int32Array | null {
    return this.ctx.nav?.flowTo(this.door.step.x, this.door.step.z) ?? null;
  }
  /** Once it is down they go for those who run out of it. */
  next(): Prey | null {
    return this.door.broken ? this.runaway(this.door) : null;
  }
  hurt(amount: number, from: THREE.Vector3): void {
    if (this.door.broken) {
      this.indoors(this.door)[0]?.hurt(amount * RULE.insideShare, from);
      return;
    }
    if (this.door.hit(amount * RULE.doorShare, from)) this.onBreak(this);
    else this.onHit(this);
  }
}

const names = (v: Villager[]) =>
  v
    .map((o) => o.who.name)
    .join(", ")
    .replace(/, ([^,]*)$/, " and $1");

export async function createVillagers(ctx: GameContext): Promise<Villagers> {
  const doors = ctx.doors;
  const nav = ctx.nav;
  if (!doors?.list.length || !nav) throw new Error("no doors or routes");

  const tools = await loadTools(ctx);
  let standIn: ReturnType<typeof loadStandIn> | null = null;
  const bodies = await Promise.all(
    PEOPLE.map((p) =>
      loadBody(ctx, p.id).catch((err) => {
        console.warn("[villagers] stand-in for", p.id, err);
        return (standIn ??= loadStandIn(ctx));
      }),
    ),
  );

  const threat: World["threat"] = (x, z, r) => {
    let best: THREE.Vector3 | null = null;
    let bd = r * r;
    for (const d of ctx.damageables) {
      if (!d.alive || !("prey" in d)) continue;
      const p = d.root.position;
      const dd = (p.x - x) ** 2 + (p.z - z) ** 2;
      if (dd < bd) {
        bd = dd;
        best = p;
      }
    }
    return best;
  };

  const people: Villager[] = [];
  const graves = new Graveyard(ctx);
  /** Flowers and lanterns Owalis has left behind. */
  const posies: THREE.Object3D[] = [];
  const lanterns: THREE.Object3D[] = [];
  const indoors = (d: HouseDoor) =>
    people.filter(
      (v) => v.door === d && (v.state === "inside" || v.state === "enter"),
    );
  const world: World = {
    ctx,
    now: 0,
    night: false,
    people,
    threat,
    late: false,
    mourn(s) {
      const g = graves.last;
      if (!g) return s;
      for (const side of [-1, 1]) {
        const x = g.x + side * 0.85;
        const z = g.z - 0.3;
        if (ctx.collision.isFree(x, z, 0.35))
          return { ...s, x, z, yaw: -side * (Math.PI / 2) };
      }
      return s;
    },
    leave(s) {
      const kind = s.tool === "lantern" ? "lantern" : "posy";
      const thing = tools[kind]?.clone();
      if (!thing) return;
      const x = s.x + Math.sin(s.yaw) * 0.6;
      const z = s.z + Math.cos(s.yaw) * 0.6;
      const g = graves.last;
      const mound = g && Math.hypot(g.x - x, g.z - 0.3 - z) < 0.5 ? 0.19 : 0.01;
      thing.position.set(x, ctx.terrain.heightAt(x, z) + mound, z);
      thing.rotation.y = s.yaw + (Math.random() - 0.5) * 1.4;
      thing.traverse((o) => (o.castShadow = o.receiveShadow = true));
      thing.visible = true;
      ctx.scene.add(thing);
      if (kind === "lantern") {
        thing.getObjectByName("pool")!.visible = true;
        lanterns.push(thing);
        return;
      }
      posies.push(thing);
      if (posies.length > 6) ctx.scene.remove(posies.shift()!);
    },
    tended(s) {
      tend(s.x + Math.sin(s.yaw), s.z + Math.cos(s.yaw));
    },
    refuge(v) {
      const beset = (d: HouseDoor) =>
        world.night && !!threat(d.step.x, d.step.z, 5);
      if (!v.own.broken && !beset(v.own)) return v.own;
      let best: HouseDoor | null = null;
      let bd = Infinity;
      for (const d of doors.list) {
        if (d.broken || beset(d)) continue;
        const l = nav.left(
          nav.flowTo(d.step.x, d.step.z)!,
          Math.round(v.position.x),
          Math.round(v.position.z),
        );
        const far = Number.isFinite(l)
          ? l
          : 500 + d.step.distanceTo(v.position);
        if (far < bd) {
          bd = far;
          best = d;
        }
      }
      return best;
    },
    siege: (d) => homes.find((h) => h.door === d && h.valid) ?? null,
    manned: (d) => people.some((v) => v.door === d && v.state === "inside"),
    hideout(v) {
      let best = v.own.step as { x: number; z: number };
      let most = -Infinity;
      for (const s of havens) {
        const d = Math.hypot(s.x - v.position.x, s.z - v.position.z);
        if (d < 8 || d > 70) continue;
        const z = threat(s.x, s.z, 30);
        const safe = z ? Math.hypot(z.x - s.x, z.z - s.z) : 30;
        const score = safe - d * 0.25 + Math.random() * 6;
        if (score > most) {
          most = score;
          best = s;
        }
      }
      return best;
    },
    died(v) {
      if (!people.some((o) => o.alive && o.own === v.own))
        houseLit.value[v.who.home] = 0;
      const left = people.filter((o) => o.alive).length;
      const loss =
        v.who.job === "Fletcher"
          ? "No one is left to make arrows."
          : v.who.job === "Healer"
            ? "No one is left to treat wounds."
            : v.who.job === "Lamplighter"
              ? "No one is left to tend the lamps."
              : "";
      ctx.events.emit("notice", {
        title: `${v.who.name} is dead`,
        text:
          left === 0
            ? "The village is empty."
            : `${loss ? loss + " " : ""}${left} still alive.`,
        tone: "bad",
      });
    },
  };

  PEOPLE.forEach((who, i) => {
    const own = doors.of(who.home);
    if (!own) return;
    const spots = [...who.day, who.far, ...(who.evening ?? [])];
    for (const s of spots) settle(ctx, s);
    const v = new Villager(who, bodies[i]!, own, world);
    const kinds = new Set<Tool>();
    for (const s of spots) if (s.tool) kinds.add(s.tool);
    for (const k of kinds) if (tools[k]) v.attach(k, tools[k]!.clone());
    ctx.warm.push(...v.rehearse());
    people.push(v);
  });
  /** Places with a route ready. */
  const havens: { x: number; z: number }[] = [
    ...doors.list.map((d) => d.step),
    ...people.flatMap((v) => v.who.day),
  ];
  // all routes now, not in the middle of a fight
  for (const d of doors.list) nav.flowTo(d.step.x, d.step.z);
  for (const v of people)
    for (const s of [...v.who.day, v.who.far, ...(v.who.evening ?? [])])
      nav.flowTo(s.x, s.z);

  const homes = doors.list.map(
    (d) =>
      new DoorPrey(
        ctx,
        d,
        indoors,
        ({ door }) => {
          const inside = indoors(door);
          ctx.events.emit("notice", {
            title: "They broke the door",
            text: `${names(inside)} ${inside.length > 1 ? "are" : "is"} running for dear life.`,
            tone: "bad",
          });
          // they fall in with it, which is the moment to get past them
          for (const d of ctx.damageables) {
            const z = d as Partial<Zombie>;
            if (z.shove && d.root.position.distanceTo(door.step) < 2.4)
              z.shove(-door.out.x, -door.out.z, 1.3);
          }
        },
        (h) => {
          if (world.now - h.warned < 60) return;
          h.warned = world.now;
          ctx.events.emit("notice", {
            title: "A home is under attack",
            text: `${names(indoors(h.door))}, ${bearing(h.position)}`,
            tone: "bad",
          });
        },
        (door) => {
          let best: Villager | null = null;
          let bd = 16;
          for (const v of people) {
            const d = v.position.distanceTo(door.step);
            if (v.exposed && d < bd) {
              bd = d;
              best = v;
            }
          }
          return best;
        },
      ),
  );

  /** "north of the square" and so on, from the village centre. */
  function bearing(p: THREE.Vector3): string {
    const a = Math.round((Math.atan2(p.x, -p.z) / (Math.PI * 2)) * 8 + 8) % 8;
    const w = ["north", "north-east", "east", "south-east"]
      .concat(["south", "south-west", "west", "north-west"])
      .at(a);
    return `${w} of the square`;
  }

  /* ------------------------------------------------------------- the day */

  let started = false;
  let lastPhase = "";
  let rung = false;
  let strayed: Villager | null = null;
  /** Health left in the flower charm the player carries. */
  let charm = 0;
  let lastStray = "";

  function pickStray(): void {
    for (const v of people) v.strays = v.pastNoon = false;
    const can = people.filter((v) => v.alive && v.who.id !== lastStray);
    strayed = can[Math.floor(Math.random() * can.length)] ?? null;
    if (strayed) {
      strayed.strays = true;
      lastStray = strayed.who.id;
    }
  }

  function begin(): void {
    houseLit.value.fill(1);
    for (const d of doors!.list) d.repair();
    people.forEach((v, i) => {
      v.reset();
      v.place(i % 2);
    });
    rung = false;
    lastPhase = "day";
    charm = 0;
    untend();
    for (const p of [...posies.splice(0), ...lanterns.splice(0)])
      ctx.scene.remove(p);
    pickStray();
  }

  function onPhase(phase: string): void {
    if (phase === "day") {
      for (const d of doors!.list) d.repair();
      let k = 0;
      for (const v of people) {
        if (!v.alive) {
          if (v.bury()) graves.bury(v.who.name);
        } else {
          v.gift = true;
          v.wake();
          if (v.state === "inside") {
            v.door = v.own;
            v.position.copy(v.own.inside);
            outAt.push({ v, at: world.now + 0.8 + k++ * 1.6 });
          } else if (v.state !== "enter" && v.state !== "exit") {
            v.door = v.own;
            v.goTo(v.who.day[0]!);
          }
        }
      }
      rung = false;
      charm = 0;
      untend();
      for (const l of lanterns.splice(0)) ctx.scene.remove(l);
      pickStray();
      const n = people.filter((v) => v.alive).length;
      if (n)
        ctx.events.emit("notice", {
          title:
            n === people.length
              ? "Everyone made it"
              : `${n} of ${people.length} live`,
          text: "The doors are mended. The village goes back to work.",
          tone: n === people.length ? "good" : "info",
        });
    } else if (phase === "night")
      for (const v of people) if (v.who.job !== "Lamplighter") v.gift = true;
  }
  const outAt: { v: Villager; at: number }[] = [];

  function ring(): void {
    rung = true;
    outAt.length = 0;
    sfx.bell(0.9, 5, { x: 0, y: 6, z: 0 });
    for (const v of people) {
      if (!v.exposed) continue;
      if (v.strays) v.stop();
      else if (v.who.evening) v.goRound();
      else v.goHome();
    }
    const lit = people.find((v) => v.duty);
    const late = strayed?.alive ? strayed : null;
    ctx.events.emit("notice", {
      title: "The evening bell",
      text: late
        ? `${late.who.name} is still ${late.who.far.where}. Bring them home.`
        : lit
          ? `Everyone is going home. ${lit.who.name} sees to the lamps.`
          : "Everyone is going home.",
      tone: "info",
    });
  }

  const lantern = people
    .find((v) => v.who.evening)
    ?.root.getObjectByName("lantern");
  // after everything has moved, before the picture is drawn
  ctx.beforeRender.push(() =>
    lampLight(ctx, lantern?.visible ? lantern : null),
  );

  const offRestart = ctx.events.on("game-restart", () => {
    begin();
    // straight into another phase after a restart in the night
    lastPhase = "day";
  });

  /* ------------------------------------------------------- talking to people */

  let press = false;
  const onKey = (e: KeyboardEvent) => {
    if (e.code === "KeyE" && !e.repeat) press = true;
  };
  addEventListener("keydown", onKey);
  let hint = "";
  let mendAt = 0;

  function offer(v: Villager): { text: string; act: () => void } | null {
    const n = v.who.name;
    if (v.state === "wait" && rung)
      return { text: `Lead ${n} home  [E]`, act: () => v.follow() };
    if (v.state === "follow")
      return { text: `Tell ${n} to wait  [E]`, act: () => v.stop() };
    if (!v.gift) return null;
    if (v.who.job === "Fletcher")
      return {
        text: `Take arrows from ${n}  [E]`,
        act: () => {
          v.gift = false;
          ctx.events.emit("arrows-given", { count: RULE.arrows });
        },
      };
    const p = ctx.player;
    if (v.who.job === "Lamplighter" && v.state !== "inside")
      return {
        text: `Take a flower charm from ${n}  [E]`,
        act: () => {
          v.gift = false;
          charm = RULE.charm;
          sfx.holster();
          ctx.events.emit("notice", {
            title: "A flower charm",
            text: `"Keep it close, it eases the hurt." Mends your wounds until dawn.`,
            tone: "good",
          });
        },
      };
    if (v.who.job === "Healer" && p.health < p.maxHealth - 5)
      return {
        text: `Let ${n} treat your wounds  [E]`,
        act: () => {
          v.gift = false;
          p.health = p.maxHealth;
          sfx.holster();
        },
      };
    return null;
  }

  function interact(): void {
    const P = ctx.player.position;
    const f = ctx.player.forward;
    let best: ReturnType<typeof offer> = null;
    let score = 0.55;
    const aim = (x: number, z: number, reach: number): number => {
      const dx = x - P.x;
      const dz = z - P.z;
      const d = Math.hypot(dx, dz);
      if (d > reach) return -1;
      const fl = Math.hypot(f.x, f.z) || 1;
      return d < 0.5 ? 1 : (dx * f.x + dz * f.z) / (d * fl);
    };
    for (const v of people) {
      if (!v.alive || v.state === "enter" || v.state === "exit") continue;
      const door = v.state === "inside";
      const at = door ? v.door.spec.sill : v.position;
      const s = aim(at.x, at.z, door ? 2.2 : RULE.reach);
      if (s <= score) continue;
      const o = offer(v);
      if (!o) continue;
      best = o;
      score = s;
    }
    if (!best)
      for (const d of doors!.list) {
        if (
          d.damage <= 0.02 ||
          !people.some((v) => v.alive && (v.door === d || v.own === d))
        )
          continue;
        const s = aim(d.spec.sill.x, d.spec.sill.z, 2.6);
        if (s <= score || threat(d.step.x, d.step.z, 2.2)) continue;
        score = s;
        best = {
          text: d.broken
            ? "Board up the doorway  [E]"
            : `Mend the door, ${Math.round((1 - d.damage) * 100)}% whole  [E]`,
          act: () => {
            if (world.now < mendAt) return;
            mendAt = world.now + RULE.mendEvery;
            d.mend(RULE.mend);
          },
        };
      }
    const mine = hint !== "" && ws.hint === hint;
    if (best && (ws.hint === "" || mine)) {
      ws.hint = hint = best.text;
      if (press) {
        best.act();
        ws.hint = hint = "";
      }
    } else {
      if (mine) ws.hint = "";
      hint = "";
    }
    press = false;
  }

  /* ----------------------------------------------------------------- news */

  let lastNews = "";
  let newsT = 0;
  function news(dt: number): void {
    newsT -= dt;
    if (newsT > 0) return;
    newsT = 0.3;
    const list = people.map((v) => {
      const besieged =
        v.state === "inside" &&
        (v.door.broken ||
          v.door.alight ||
          (v.door.damage > 0 && !!threat(v.door.step.x, v.door.step.z, 3.5)));
      const hunted =
        v.held || v.state === "panic" || (world.night && v.state === "flee");
      const state: HudState = !v.alive
        ? "dead"
        : besieged || hunted || world.now - v.hurtAt < 4
          ? "attacked"
          : v.state === "inside" || v.state === "enter"
            ? "home"
            : (rung || world.night) &&
                (v.state === "wait" || v.state === "follow" || v.strays)
              ? "straggler"
              : "out";
      return { name: v.who.name, job: v.who.job as string, state };
    });
    const key = list.map((l) => l.state).join();
    if (key === lastNews) return;
    lastNews = key;
    ctx.events.emit("villagers-changed", { list });
  }

  /* --------------------------------------------------------------- update */

  function update(dt: number, time: number): void {
    if (!ctx.player || !ctx.time) return;
    if (!started) {
      if (!ctx.playing) return;
      started = true;
      begin();
    }
    if (dt <= 0) return;
    world.now = time;
    const t = ctx.time;
    world.night =
      t.phase === "night" || (t.phase === "dusk" && t.nightFactor > 0.6);
    if (t.phase !== lastPhase) {
      lastPhase = t.phase;
      onPhase(t.phase);
    }
    if (t.phase === "day") {
      if (!rung && t.phaseLength - t.phaseTime < RULE.bell) ring();
      if (
        strayed &&
        !strayed.pastNoon &&
        t.phaseTime > t.phaseLength * RULE.noon
      ) {
        strayed.pastNoon = true;
        if (strayed.state === "busy" && !strayed.spot?.seat)
          strayed.goTo(strayed.who.far);
      }
      // whoever slipped in at first light, or hid from a stray zombie, comes out later
      if (!rung)
        for (const v of people)
          if (v.state === "inside" && !outAt.some((o) => o.v === v))
            outAt.push({ v, at: time + 6 });
      for (let i = outAt.length - 1; i >= 0; i--)
        if (time > outAt[i]!.at) {
          outAt[i]!.v.goOut();
          outAt.splice(i, 1);
        }
    } else if (!rung) ring();

    // nobody is left standing about after dark
    world.late = t.phase !== "day" || t.phaseTime > t.phaseLength * RULE.late;
    for (const v of people) {
      if (((rung && !v.duty) || world.night) && !v.strays)
        if (v.state === "busy" || v.state === "walk") v.goHome();
      if (v.state === "follow") {
        const d = world.refuge(v);
        if (d && d.step.distanceTo(v.position) < RULE.release) {
          v.goHome(true);
          v.strays = false;
          ctx.events.emit("notice", {
            title: `${v.who.name} is home`,
            text: "Barred in for the night.",
            tone: "good",
          });
        }
      }
    }
    // nobody stays in a house without a door
    for (const d of doors!.list) {
      if (!d.broken || t.phase === "day") continue;
      indoors(d).forEach((v, i) =>
        v.breakOut(0.35 + i * 0.7 + Math.random() * 0.25),
      );
    }
    for (const v of people) v.update(dt);
    if (charm > 0 && ctx.player.alive) {
      const p = ctx.player;
      const k = Math.min(charm, RULE.charmRate * dt, p.maxHealth - p.health);
      if (k > 0) {
        p.health += k;
        charm -= k;
        if (charm <= 1e-3) {
          charm = 0;
          ctx.events.emit("notice", {
            title: "The flower charm has wilted",
            text: "Owalis will have a new one tomorrow.",
            tone: "info",
          });
        }
      }
    }
    for (const d of doors!.list) {
      let open = false;
      for (const v of people)
        if (v.door === d && (v.state === "enter" || v.state === "exit"))
          open = true;
      d.open(open);
      d.locked = !open;
    }
    if (ctx.playing) interact();
    news(dt);
  }

  return {
    people,
    get escorting() {
      return people.some((v) => v.state === "follow");
    },
    preyNear(x, z) {
      let best: Prey | null = null;
      let bd = TUNE.villagerRange;
      for (const v of people) {
        if (!v.exposed) continue;
        const d = Math.hypot(v.position.x - x, v.position.z - z);
        if (d < bd) {
          bd = d;
          best = v;
        }
      }
      if (best || Math.random() > TUNE.homeChance) return best;
      bd = TUNE.homeRange;
      for (const h of homes) {
        const d = Math.hypot(h.position.x - x, h.position.z - z);
        if (d < bd && h.valid) {
          bd = d;
          best = h;
        }
      }
      return best;
    },
    raidTarget() {
      const taken = homes.filter((h) => h.valid);
      return taken[Math.floor(Math.random() * taken.length)] ?? null;
    },
    update,
    dispose() {
      offRestart();
      removeEventListener("keydown", onKey);
    },
  };
}

export { LIFE };
