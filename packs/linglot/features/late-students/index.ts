import { defineFeature } from "@linglot/core";
import { LATE_STUDENTS_DEFAULTS, lateStudentsSettingsSchema } from "./settings.js";

export const FEATURE_ID = "late-students";

/** Registered empty so the shared files are settled; its behaviour is task T5 of the operating plan. */
export const lateStudents = defineFeature({
  id: FEATURE_ID,
  version: "0.1.0",
  title: { vi: "Nhắc học sinh vắng, vào muộn", en: "Late and absent students" },
  description: {
    vi: "Đọc tin điểm danh trong nhóm GV LINGLOT ONLINE rồi nhắn ngay nhóm riêng của học sinh vắng hoặc vào muộn. Phần này đang được xây dựng: chưa làm gì cho tới bản sau.",
    en: "Reads the attendance messages in the GV LINGLOT ONLINE group and writes at once to the private group of an absent or late student. Being built: it does nothing until a later version.",
  },
  source: ["BS-1"],
  defaultMode: "shadow",
  settings: { schema: lateStudentsSettingsSchema, defaults: LATE_STUDENTS_DEFAULTS },
});
