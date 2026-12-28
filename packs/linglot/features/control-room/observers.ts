import type { AlertEvent, Observer } from "@linglot/core";
import { tellAdmins } from "./admins.js";
import type { Ctx } from "./engine.js";

export const OBSERVERS = { unpaid: "ai-unpaid", odd: "ai-odd", away: "ai-away" } as const;

export const controlRoomObservers: Observer[] = [
  {
    // The AI's money is gone: only whoever looks after him can help, and hears it from him, once a day. Also while a second account still
    // carries his talk: marking waits, and nobody would know why. That he has stopped is said even if the other was said that day.
    id: OBSERVERS.unpaid,
    on: "alert.raised",
    filter: (e: AlertEvent) => /^ai-unpaid(?::|$)/u.test(e.key),
    handle(c, e: AlertEvent) {
      const stopped = e.key === "ai-unpaid";
      tellAdmins(c as Ctx, `ai-unpaid${stopped ? "" : ":reserve"}`, stopped
        ? {
          vi: `${e.titleVi} ạ, nên {{me}} đang chưa trả lời tin, đọc ảnh hay chấm bài được. Nạp thêm thì vài phút sau {{me}} tự chạy lại, không phải bật gì; bài các em gửi trong lúc này {{me}} vẫn giữ để làm sau.`,
          en: `${e.titleEn}, so I cannot answer, read pictures or mark work right now. A few minutes after it is topped up I start again by myself, and the homework sent meanwhile is kept.`,
        }
        : {
          vi: `${e.titleVi} ạ. {{Me}} vẫn trả lời tin bằng tài khoản dự phòng, nhưng có việc phải chờ, nhất là chấm bài. Nạp thêm thì vài phút sau {{me}} tự chạy lại như cũ, không phải bật gì; bài các em gửi trong lúc này {{me}} vẫn giữ để làm sau.`,
          en: `${e.titleEn}. I still answer, on the second account, but some work has to wait, above all marking. A few minutes after it is topped up I go on as before by myself, and the homework sent meanwhile is kept.`,
        });
      return Promise.resolve();
    },
  },
  {
    // One model he works with first is down, odd or dear, while another may cover for it: the words say which. Each once a day.
    id: OBSERVERS.odd,
    on: "alert.raised",
    filter: (e: AlertEvent) => e.key.startsWith("ai-odd:"),
    handle(c, e: AlertEvent) {
      // The title tells the findings of one model apart: each gets its own message.
      tellAdmins(c as Ctx, `${e.key}:${e.titleEn}`, { vi: `${e.titleVi} ạ. ${e.detailVi.replaceAll("Vinh", "{{me}}")}`, en: `${e.titleEn}. ${e.detailEn}` });
      return Promise.resolve();
    },
  },
  {
    // His usual AI account does not answer at all, so a dearer one works or he stands still; and it is back. Each once a day.
    id: OBSERVERS.away,
    on: "alert.raised",
    filter: (e: AlertEvent) => /^ai-(?:away|back)(?::|$)/u.test(e.key),
    handle(c, e: AlertEvent) {
      const [vi, en] = e.key === "ai-back:marking" ? ["{{Me}} chấm tiếp các bài đang chờ.", "I go on with the work that waited."]
        : e.key.startsWith("ai-back") ? ["{{Me}} quay về dùng nó.", "I go back to it."]
        : e.key === "ai-away" ? ["{{Me}} đang chưa trả lời tin, đọc ảnh hay chấm bài được. Có lại là {{me}} tự chạy tiếp, không phải bật gì; bài các em gửi trong lúc này {{me}} vẫn giữ để làm sau.", "I cannot answer, read pictures or mark work right now. I go on by myself once one answers, and the homework sent meanwhile is kept."]
        : e.key === "ai-away:marking" ? ["Bài các em gửi phải chờ, có lại là {{me}} tự chấm tiếp, không phải bật gì.", "Homework has to wait; I go on marking by myself once it answers."]
        : ["Tài khoản này đắt hơn, và có việc phải chờ, nhất là chấm bài. Bên kia chạy lại là {{me}} tự quay về, không phải bật gì.", "This account is dearer, and some work has to wait, above all marking. I go back by myself once the other answers."];
      tellAdmins(c as Ctx, e.key, { vi: `${e.titleVi.replace("Vinh", "{{me}}")} ạ. ${vi}`, en: `${e.titleEn.replace("Vinh runs", "I run")}. ${en}` });
      return Promise.resolve();
    },
  },
];
