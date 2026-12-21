import { vnDate, type GroupInfo } from "@linglot/core";
import { createLinglotPack, type RosterEntry, type RosterSource } from "@linglot/pack-linglot";
import { checkSends, simulateDays } from "@linglot/testkit/simulate";
import { createTestBot } from "@linglot/testkit/test-bot";
import { PINNED_LIMITS, SEND_CHECK_NAMES, type DayCheck } from "./day.js";
import { t1 } from "./pilot/t1.js";
import { t2 } from "./pilot/t2.js";
import { t3 } from "./pilot/t3.js";
import { t4 } from "./pilot/t4.js";
import { t5 } from "./pilot/t5.js";
import { t6 } from "./pilot/t6.js";
import { t7 } from "./pilot/t7.js";
import { t8 } from "./pilot/t8.js";
import { t9 } from "./pilot/t9.js";
import { t10 } from "./pilot/t10.js";
import { CLASS, CONTROL, COORDINATOR, MAIN, MEMBERS, OWNER, STAFF_GROUP, STUDENTS, TEACHERS, fileSheets, type ClassFile, type PilotPart, type PilotWorld } from "./pilot/world.js";

/*
 * One pilot week on cô Hà's rules: the whole bot, one invented class, Monday 21 to Sunday 27 December 2026, on a fake channel
 * and a fake clock that steps five minutes at a time. Every feature stands as after an install; T1 starts them all with "Vinh bắt đầu
 * đi". Every task checks its own part (`pilot/<task>.ts`).
 */

const MONDAY = vnDate(2026, 12, 21);
export const PILOT_PARTS: PilotPart[] = [t1, t2, t3, t4, t5, t6, t7, t8, t9, t10];

export type PilotReport = { checks: (DayCheck & { task: string })[]; sent: number; familySent: number; simulationOnlyVi: string[]; ok: boolean };

class PilotRoster implements RosterSource {
  read(): Promise<RosterEntry[]> {
    return Promise.resolve(STUDENTS.map((s, i) => ({ name: s.name, row: i + 2 })));
  }
}

const GROUPS: GroupInfo[] = [
  { id: CONTROL, name: "Vận hành thử", memberCount: 3 },
  { id: STAFF_GROUP, name: "GV LINGLOT ONLINE", memberCount: 27 },
  { id: TEACHERS, name: `GV ${CLASS}`, memberCount: 3 },
  { id: MAIN, name: `${CLASS} NHÓM CHÍNH`, memberCount: 12 },
  ...STUDENTS.map((s, i) => ({ id: s.threadId, name: i % 2 === 0 ? `${CLASS}. ${s.name}` : `${CLASS} ${s.name}`, memberCount: 4 })),
];

/** Runs the pilot week in a throwaway folder; `parts`: only some tasks' checks (default all). Never touches a real data folder or Zalo. */
export async function runPilotWeek(o: { assetsRoot?: string; parts?: PilotPart[] } = {}): Promise<PilotReport> {
  const parts = o.parts ?? PILOT_PARTS;
  const checks: PilotReport["checks"] = [];
  const file: ClassFile = Object.assign({}, ...parts.map((p) => structuredClone(p.file ?? {}))) as ClassFile;
  const tb = await createTestBot({
    pack: createLinglotPack({ roster: new PilotRoster(), sheets: fileSheets(file) }),
    start: MONDAY,
    machine: { controlGroupId: CONTROL, admins: [] },
    settings: { "group-registry.sheets": [{ classId: CLASS, sheetId: "sheet-b1-9" }], ...(Object.assign({}, ...parts.map((p) => p.settings ?? {})) as Record<string, unknown>) },
    heartbeatMs: 15 * 60_000,
    ...(o.assetsRoot !== undefined ? { assetsRoot: o.assetsRoot } : {}),
  });
  const world = (task: string): PilotWorld => ({
    t: tb,
    file,
    check: (nameVi, ok, detailVi = "") => void checks.push({ task, nameVi, ok, detailVi }),
    sentTo: (threadId, since) => tb.channel.sentLog.filter((l) => l.message.threadId === threadId && (since === undefined || l.at.getTime() >= since.getTime())).map((l) => l.message.text ?? ""),
  });
  try {
    tb.channel.groups = GROUPS;
    for (const [id, members] of Object.entries(MEMBERS)) tb.channel.members.set(id, members);
    const dir = tb.bot.services.directory;
    for (const id of [OWNER, COORDINATOR]) dir.grantRole(id, "bql");
    dir.grantRole(OWNER, "owner");
    try {
      await simulateDays(tb, 7, parts.flatMap((p) => p.steps.map((s) => ({ at: s.at, do: async () => s.do(world(p.task)) }))));
    } catch (err) {
      world("T1").check("Tuần chạy hết, không lỗi", false, err instanceof Error ? err.message : String(err));
    }
    const families = new Set([MAIN, ...STUDENTS.map((s) => s.threadId)]);
    const L = PINNED_LIMITS;
    const sends = checkSends(tb.channel.sentLog, { perMinute: L.perMinute, threadSpacingMs: L.threadSpacingSeconds * 1000, quietStart: L.quietStart, quietEnd: L.quietEnd }, { threads: families, approved: [] });
    for (const r of sends) if (r.id !== "family-approved-only") world("T1").check(SEND_CHECK_NAMES[r.id], r.ok, r.offending.slice(0, 3).map((l) => l.message.threadId).join(", "));
    const status = tb.bot.status();
    world("T1").check("Lúc kết thúc: bot vẫn chạy, mọi tính năng đều nạp được", status.phase === "running" && status.features.failed.length === 0, status.phase);
    return { checks, sent: tb.channel.sentLog.length, familySent: tb.channel.sentLog.filter((l) => families.has(l.message.threadId)).length, simulationOnlyVi: [], ok: checks.every((c) => c.ok) };
  } finally {
    await tb.close();
  }
}
