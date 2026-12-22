import { expect, test, vi } from "vitest";
import { EventBus } from "./events";

test("everyone who listens is told, until they leave", () => {
  const bus = new EventBus();
  const a = vi.fn();
  const b = vi.fn();
  const leave = bus.on("arrows-changed", a);
  bus.on("arrows-changed", b);

  bus.emit("arrows-changed", { inQuiver: 3 });
  leave();
  bus.emit("arrows-changed", { inQuiver: 2 });

  expect(a.mock.calls).toEqual([[{ inQuiver: 3 }]]);
  expect(b).toHaveBeenCalledTimes(2);
});
