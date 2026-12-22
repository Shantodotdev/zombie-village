import type { GameEvents } from "../../core/events";

/** The seven villagers on screen: roster marks, their page in the pause menu, and news lines. */
type Person = GameEvents["villagers-changed"]["list"][number];
type News = GameEvents["notice"];

/** Column of each trade in folk.webp. */
const TRADES = [
  "fletcher",
  "healer",
  "farmer",
  "cowherd",
  "woodcutter",
  "water carrier",
  "lamplighter",
];
const WORDS: Record<Person["state"], string> = {
  out: "At work",
  home: "Safe at home",
  straggler: "Still out",
  attacked: "Under attack",
  dead: "Dead",
};
const NAMES_FOR = 5;
const NEWS_FOR = 5;
/** Between two lines, so the first has left before the next arrives. */
const NEWS_GAP = 0.35;
/** A danger may cut a calmer line short, but not before it could be read. */
const NEWS_MIN = 1.6;

export const FOLK_HTML = `<div id="vod-folk"></div>`;
export const NEWS_HTML = `<div id="vod-news"><b></b><span></span></div>`;

export const joined = (names: string[]) =>
  names.length < 2
    ? names.join("")
    : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;

function mark(p: Person, i: number) {
  const el = document.createElement("div");
  const trade = TRADES.indexOf(p.job.toLowerCase());
  el.className = `vod-soul ${p.state}`;
  el.style.setProperty("--col", String(trade < 0 ? i % 7 : trade));
  el.innerHTML = "<i></i><em></em><span></span>";
  el.lastElementChild!.textContent = p.name;
  return el;
}

export function createFolk(wrap: HTMLElement) {
  const $ = (id: string) => wrap.querySelector("#" + id) as HTMLElement;
  const rosterEl = $("vod-folk");
  const newsEl = $("vod-news");
  let list: Person[] = [];
  let marks: HTMLElement[] = [];
  let hideAt: number[] = [];
  let now = 0;

  function changed(next: Person[]) {
    const same =
      next.length === list.length &&
      next.every((p, i) => p.name === list[i].name);
    if (!same) {
      marks = next.map(mark);
      hideAt = next.map(() => 0);
      rosterEl.replaceChildren(...marks);
    }
    next.forEach((p, i) => {
      if (same && p.state === list[i].state) return;
      marks[i].className = `vod-soul ${p.state} named`;
      hideAt[i] = now + NAMES_FOR;
    });
    list = next.map((p) => ({ ...p }));
    // everything about the villagers stays hidden until they exist
    wrap.classList.toggle("peopled", list.length > 0);
  }

  /** The page beside the pause menu; written when it opens. */
  function drawPause() {
    if (!list.length) return;
    $("vod-alive").textContent = count();
    $("vod-people").replaceChildren(
      ...list.map((p, i) => {
        const row = document.createElement("div");
        row.className = p.state;
        const text = document.createElement("p");
        const job = document.createElement("small");
        const state = document.createElement("strong");
        job.textContent = p.job;
        state.textContent = WORDS[p.state];
        text.append(p.name, job);
        row.append(mark(p, i), text, state);
        return row;
      }),
    );
  }

  function drawDeath() {
    if (!list.length) return;
    $("vod-s-alive").textContent = count();
    $("vod-s-lost").textContent = lost();
    $("vod-s-folk").replaceChildren(...list.map(mark));
  }

  const alive = () => list.filter((p) => p.state !== "dead").length;
  const count = () => `${alive()} of ${list.length} villagers alive`;
  function lost() {
    const dead = list.filter((p) => p.state === "dead").map((p) => p.name);
    if (!dead.length) return "No one was lost";
    return `Dead: ${joined(dead)}`;
  }

  // ------------------------------------------------------------ news
  const queue: News[] = [];
  let shown: News | null = null;
  let shownAt = 0;
  let freeAt = 0;

  function notice(n: News) {
    if (shown?.title === n.title && shown.text === n.text) return;
    if (queue.some((o) => o.title === n.title && o.text === n.text)) return;
    // dangers go before anything calm that still waits
    const at = n.tone === "bad" ? queue.findIndex((o) => o.tone !== "bad") : -1;
    if (at < 0) queue.push(n);
    else queue.splice(at, 0, n);
    // old small talk is dropped before it can delay what matters
    while (queue.length > 4) {
      const calm = queue.findIndex((o) => o.tone !== "bad");
      queue.splice(calm < 0 ? 0 : calm, 1);
    }
  }

  function hush() {
    shown = null;
    queue.length = 0;
    newsEl.classList.remove("show");
  }

  /** Call only while the HUD is on screen: a pause must not eat a line. */
  function update(dt: number) {
    now += dt;
    for (let i = 0; i < marks.length; i++)
      if (hideAt[i] && now >= hideAt[i]) {
        hideAt[i] = 0;
        marks[i].classList.remove("named");
      }
    if (shown) {
      const age = now - shownAt;
      const urgent = queue[0]?.tone === "bad" && shown.tone !== "bad";
      if (age < (urgent ? NEWS_MIN : NEWS_FOR)) return;
      shown = null;
      freeAt = now + NEWS_GAP;
      newsEl.classList.remove("show");
    } else if (queue.length && now >= freeAt) {
      shown = queue.shift()!;
      shownAt = now;
      (newsEl.firstElementChild as HTMLElement).textContent = shown.title;
      (newsEl.lastElementChild as HTMLElement).textContent = shown.text;
      newsEl.className = `show ${shown.tone}`;
      return shown;
    }
  }

  return {
    changed,
    notice,
    hush,
    update,
    drawPause,
    drawDeath,
    count,
    lost,
    any: () => list.length > 0,
  };
}
