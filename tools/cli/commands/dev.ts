import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {
  type Command,
  Fault,
  flag,
  ROOT,
  refuseRest,
  SANDBOX,
  say,
  show,
} from "../lib.ts";

/** Fixed: the play-tests and every guide count on it. */
export const URL_DEV = "http://127.0.0.1:5173";
const LOG = path.join(SANDBOX, "dev.log");
const PID = path.join(SANDBOX, "dev.pid");

export async function answers(): Promise<boolean> {
  try {
    return (await fetch(URL_DEV, { signal: AbortSignal.timeout(2000) })).ok;
  } catch {
    return false;
  }
}

const ours = (): number | null => {
  if (!fs.existsSync(PID)) return null;
  const pid = Number(fs.readFileSync(PID, "utf8"));
  try {
    process.kill(pid, 0);
    return pid;
  } catch {
    fs.rmSync(PID);
    return null;
  }
};

/** Starts the server in the background unless one is running already. */
export async function ensureServer(): Promise<"running" | "started"> {
  if (await answers()) return "running";
  fs.mkdirSync(SANDBOX, { recursive: true });
  const log = fs.openSync(LOG, "w");
  const child = spawn(
    path.join(ROOT, "node_modules/.bin/vite"),
    ["--host", "127.0.0.1"],
    { cwd: ROOT, detached: true, stdio: ["ignore", log, log] },
  );
  child.unref();
  fs.writeFileSync(PID, String(child.pid));
  for (let i = 0; i < 60; i++) {
    if (await answers()) return "started";
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Fault(
    `the server did not come up:\n${fs.readFileSync(LOG, "utf8")}`,
  );
}

export const dev: Command = {
  name: "dev",
  usage: "dev [--detach | status | down]",
  summary: `Serve the game at ${URL_DEV} (reload the page by hand after a change).`,
  async run(args) {
    if (flag(args, "detach")) {
      refuseRest(args);
      const state = await ensureServer();
      say(`${state}: ${URL_DEV}`);
      return { ok: true, state, url: URL_DEV };
    }
    const [what, ...rest] = args;
    refuseRest(rest);
    if (what === "status") {
      const up = await answers();
      const pid = ours();
      say(
        up
          ? `running at ${URL_DEV}${pid ? "" : ", started by somebody else"}`
          : "not running",
      );
      return { ok: true, up, pid };
    }
    if (what === "down") {
      const pid = ours();
      if (!pid) {
        say("no server started by ./game is running");
        return { ok: true, stopped: false };
      }
      process.kill(-pid);
      fs.rmSync(PID);
      say("stopped");
      return { ok: true, stopped: true };
    }
    if (what) throw new Fault(`dev: not understood: ${what}`);
    if (await answers()) {
      say(`running already: ${URL_DEV}`);
      return { ok: true, state: "running", url: URL_DEV };
    }
    return { ok: show("vite", ["--host", "127.0.0.1"]) };
  },
};
