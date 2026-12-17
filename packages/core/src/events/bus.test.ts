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

  it("an async handler that rejects is logged and the next still runs", async () => {
    const error = vi.fn();
    const bus = new EventBus<Ext>({ warn: vi.fn(), error });
    let ran = false;
    bus.on("pack.thing", function rejects() { return Promise.reject(new Error("late")); });
    bus.on("pack.thing", () => { ran = true; });
    await bus.emit("pack.thing", { n: 1 });
    expect(ran).toBe(true);
    expect(error.mock.calls[0]![0]).toMatchObject({ handler: "rejects" });
  });

  it("without a logger, failures go to console.error", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const bus = new EventBus<Ext>();
    bus.on("pack.thing", function bad() { throw new Error("x"); });
    await bus.emit("pack.thing", { n: 1 });
    expect(spy).toHaveBeenCalledOnce();
    spy.mockRestore();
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
