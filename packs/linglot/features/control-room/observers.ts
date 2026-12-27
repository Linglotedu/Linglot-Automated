import { biText, vnParts, type AlertEvent, type IncomingEvent, type Observer } from "@linglot/core";
import { noteControlRoom, noteJoiners, type Ctx } from "./engine.js";

export const OBSERVERS = { firstRoles: "first-roles", joiners: "joiners", unpaid: "ai-unpaid" } as const;

export const controlRoomObservers: Observer[] = [
  {
    // The registry announces that it classified a group; only the pinned control group counts.
    id: OBSERVERS.firstRoles,
    on: "group.classified",
    handle(c, e: { groupId: string }) {
      const ctx = c as Ctx;
      if (e.groupId === ctx.pack.pinned().controlGroupId) noteControlRoom(ctx);
      return Promise.resolve();
    },
  },
  {
    id: OBSERVERS.joiners,
    on: "group.changed",
    filter: (e: IncomingEvent) => e.groupEvent?.type === "member_joined",
    async handle(c, e: IncomingEvent) {
      const ctx = c as Ctx;
      if (e.threadId !== ctx.pack.pinned().controlGroupId) return;
      await noteJoiners(ctx, e.groupEvent?.memberIds ?? []);
    },
  },
  {
    // The AI's money is gone: only whoever looks after him can help, and hears it from him, once a day. Also while a second account still
    // carries his talk: marking waits, and nobody would know why. That he has stopped is said even if the other was said that day.
    id: OBSERVERS.unpaid,
    on: "alert.raised",
    filter: (e: AlertEvent) => /^ai-unpaid(?::|$)/u.test(e.key),
    handle(c, e: AlertEvent) {
      const ctx = c as Ctx;
      const { y, m, d } = vnParts(ctx.clock.now());
      const stopped = e.key === "ai-unpaid";
      const text = biText(stopped
        ? {
          vi: `${e.titleVi} ạ, nên {{me}} đang chưa trả lời tin, đọc ảnh hay chấm bài được. Nạp thêm thì vài phút sau {{me}} tự chạy lại, không phải bật gì; bài các em gửi trong lúc này {{me}} vẫn giữ để làm sau.`,
          en: `${e.titleEn}, so I cannot answer, read pictures or mark work right now. A few minutes after it is topped up I start again by myself, and the homework sent meanwhile is kept.`,
        }
        : {
          vi: `${e.titleVi} ạ. {{Me}} vẫn trả lời tin bằng tài khoản dự phòng, nhưng có việc phải chờ, nhất là chấm bài. Nạp thêm thì vài phút sau {{me}} tự chạy lại như cũ, không phải bật gì; bài các em gửi trong lúc này {{me}} vẫn giữ để làm sau.`,
          en: `${e.titleEn}. I still answer, on the second account, but some work has to wait, above all marking. A few minutes after it is topped up I go on as before by myself, and the homework sent meanwhile is kept.`,
        });
      for (const id of ctx.pack.people.holders("admin", ""))
        ctx.send({ threadId: id, threadKind: "user", ...text }, { idempotencyKey: `ai-unpaid${stopped ? "" : ":reserve"}:${y}-${m}-${d}:${id}`, priority: 1, reader: { audience: "staff", zaloId: id } });
      return Promise.resolve();
    },
  },
];
