import { describe, expect, it, vi } from "vitest";
import { EventBus } from "./bus.js";
import type { CoreEvents } from "./types.js";

type Ext = CoreEvents & { "pack.thing": { n: number } };

describe("EventBus", () => {
  it("a throwing handler is logged by name and does not stop the next", async () => {
    const error = vi.fn();
    const bus = new EventBus<Ext>({ warn: vi.fn(), error });
    const seen: number[] = [];
    bus.on("pack.thing", function explodes() { throw new Error("boom"); });
    bus.on("pack.thing", (e) => { seen.push(e.n); });
    await bus.emit("pack.thing", { n: 1 });
    expect(seen).toEqual([1]);
    expect(error).toHaveBeenCalledOnce();
    expect(error.mock.calls[0]![0]).toMatchObject({ handler: "explodes" });
  });

  it("runs handlers sequentially and unsubscribe works", async () => {
    const bus = new EventBus<Ext>();
    const order: string[] = [];
    bus.on("pack.thing", async () => { await new Promise((r) => setTimeout(r, 5)); order.push("a"); });
    const off = bus.on("pack.thing", () => { order.push("b"); });
    await bus.emit("pack.thing", { n: 1 });
    expect(order).toEqual(["a", "b"]);
    off();
    await bus.emit("pack.thing", { n: 2 });
    expect(order).toEqual(["a", "b", "a"]);
  });
});
