import { createServer, type Server } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import type { AlertInput } from "@linglot/core";
import { FakeClock } from "@linglot/testkit";
import { startAdminWithRetry } from "./admin-retry.js";

const servers: Server[] = [];
afterEach(async () => {
  for (const s of servers.splice(0)) await new Promise<void>((r) => s.close(() => r()));
});

/** Listens on 127.0.0.1:`port` (0: any free port); rejects with EADDRINUSE when it is held. */
function listen(port: number): Promise<Server> {
  return new Promise((resolve, reject) => {
    const s = createServer((_q, res) => res.end("ok"));
    s.once("error", reject);
    s.listen(port, "127.0.0.1", () => resolve(s));
  });
}
const portOf = (s: Server): number => (s.address() as { port: number }).port;

describe("startAdminWithRetry", () => {
  it("a port held by another program: one critical alert, then a retry every minute serves the page once it is free", async () => {
    const squatter = await listen(0);
    const port = portOf(squatter);
    const clock = new FakeClock(new Date("2026-12-18T03:00:00Z"));
    const alerts: AlertInput[] = [];
    const log = { info: () => {}, warn: () => {} };
    const page = await startAdminWithRetry({
      port, clock, log, raise: (a) => void alerts.push(a),
      start: async () => {
        const s = await listen(port);
        return { close: () => new Promise<void>((r) => s.close(() => r())) };
      },
    });
    expect(page.current()).toBeUndefined();
    expect(alerts).toMatchObject([{ level: "critical", key: "admin.bind" }]);
    expect(alerts[0]!.detailVi).toContain(`Cổng ${port}`);
    await clock.advance(60_000);
    expect(page.current()).toBeUndefined();
    expect(alerts).toHaveLength(1); // still held: no second alert
    await new Promise<void>((r) => squatter.close(() => r()));
    await clock.advance(60_000);
    await new Promise((r) => setTimeout(r, 50));
    expect(page.current()).toBeDefined();
    const res = await fetch(`http://127.0.0.1:${port}/`);
    expect(await res.text()).toBe("ok");
    await page.close();
  });
});
