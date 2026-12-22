import type { FeatureCtx, JobDef } from "@linglot/core";
import { vnDay } from "../../src/domain/calendar.js";
import { cronAt } from "../../src/domain/text.js";
import { recheckDoubtful } from "./classify.js";
import { askGuesses, exclusive, modeOf, refreshChangedMembers, sendConfirmBatch, setRosterStatus, syncDue, syncGroups, type Ctx } from "./engine.js";
import { readUnplaced } from "./read-names.js";
import { registrySheets } from "./sheets.js";
import type { RegistrySettings } from "./settings.js";

const asCtx = (c: FeatureCtx<unknown>): Ctx => c as Ctx;

export const registryJobs: JobDef[] = [
  {
    // Looks every 10 minutes and syncs when `syncEveryHours` have passed (so: soon after the bot starts, then every 6 h).
    // A disconnected channel just means "try again at the next look".
    id: "sync",
    schedule: () => ({ cron: "*/10 * * * *" }),
    catchUpMinutes: 30,
    async run(c) {
      const ctx = asCtx(c);
      if (modeOf(ctx) === "off") return;
      await exclusive(ctx, "sync", undefined, async () => {
        if (syncDue(ctx)) {
          const out = await syncGroups(ctx);
          if ("skipped" in out) ctx.log.info({ why: out.skipped.en }, "group sync postponed");
          else ctx.log.info({ total: out.total, created: out.created, renamed: out.renamed, deactivated: out.deactivated }, "group sync done");
        } else {
          // Members of private groups are read a few at a time, so the first sync after an install is no burst.
          await refreshChangedMembers(ctx);
          await readUnplaced(ctx);
          recheckDoubtful(ctx);
        }
        askGuesses(ctx);
      });
    },
  },
  {
    id: "roster-import",
    schedule: (s) => ({ cron: cronAt((s as RegistrySettings).rosterImportAt) }),
    catchUpMinutes: 18 * 60, // any time later the same day: it only reads
    async run(c) {
      const ctx = asCtx(c);
      if (modeOf(ctx) === "off") return;
      const classes = Object.keys(registrySheets(ctx.pack.settings, ctx.pack.classes)).sort();
      if (classes.length === 0) {
        setRosterStatus(ctx, { vi: "chưa cấu hình: chưa có liên kết bảng tính của lớp nào", en: "not set up: no class has a spreadsheet link yet" });
        ctx.log.info({}, "roster import: no class sheets configured");
        return;
      }
      const day = vnDay(ctx.clock.now());
      for (const classId of classes) {
        const out = await ctx.pack.run({ action: "registry.importRoster", args: { classId, nonce: day }, requester: { kind: "scheduler" }, reason: "daily roster import" });
        if (out.status === "error") ctx.log.warn({ classId }, "roster import failed");
      }
    },
  },
  {
    id: "confirm",
    schedule: (s) => ({ cron: cronAt((s as RegistrySettings).confirmAt) }),
    catchUpMinutes: 180,
    run(c) {
      const ctx = asCtx(c);
      if (modeOf(ctx) === "off") return Promise.resolve();
      const out = sendConfirmBatch(ctx);
      ctx.log.info({ out }, "question about unclear groups");
      return Promise.resolve();
    },
  },
];
