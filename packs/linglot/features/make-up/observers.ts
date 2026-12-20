import type { IncomingEvent, Observer } from "@linglot/core";
import { onTeacherMessage, type Ctx } from "./engine.js";

export const makeUpObservers: Observer[] = [
  {
    // "Đã kèm Khôi buổi 12", "Khôi đi học lại rồi" in a class's teacher group, without a tag.
    id: "teacher-said",
    on: "message.received",
    filter: (e: IncomingEvent) => e.kind === "message" && e.threadKind === "group" && typeof e.text === "string",
    handle(c, e: IncomingEvent) {
      onTeacherMessage(c as Ctx, e);
      return Promise.resolve();
    },
  },
];
