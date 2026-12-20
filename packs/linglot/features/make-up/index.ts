import { defineFeature } from "@linglot/core";
import { MAKE_UP_DEFAULTS, makeUpSettingsSchema } from "./settings.js";

export const FEATURE_ID = "make-up";

/** Registered empty so the shared files are settled; its behaviour is task T9 of the operating plan. */
export const makeUp = defineFeature({
  id: FEATURE_ID,
  version: "0.1.0",
  title: { vi: "Kèm bù", en: "Make-up lessons" },
  description: {
    vi: "Học sinh nghỉ 2 buổi liền thì đề xuất kèm bù với ban quản lý; có lệnh mới giao giáo viên và nhắc đến khi dạy xong. Phần này đang được xây dựng: chưa làm gì cho tới bản sau.",
    en: "Proposes make-up lessons to the management for a student who missed two lessons in a row; assigns them to the teacher only when ordered and reminds until they are given. Being built: it does nothing until a later version.",
  },
  source: ["BS-1"],
  defaultMode: "shadow",
  settings: { schema: makeUpSettingsSchema, defaults: MAKE_UP_DEFAULTS },
});
