import { defineFeature, ZOOM_ATTENDANCE } from "@linglot/core";
import { z } from "zod";

/**
 * Attendance messages the Zoom tool wrote, passed on word for word to GV LINGLOT ONLINE. The dashboard's server takes them
 * (`packages/admin/src/relay.ts`) and queues them under this feature, so it holds only the title, the mode and its own switch.
 */
export const zoomAttendance = defineFeature({
  id: ZOOM_ATTENDANCE,
  version: "1.0.0",
  title: { vi: "Chuyển tin điểm danh Zoom", en: "Zoom attendance relay" },
  description: {
    vi: "Công cụ Zoom viết sẵn tin điểm danh (lớp nào, đủ hay vắng ai, ai vừa vào) và gửi sang; Linglot đăng nguyên văn vào nhóm GV LINGLOT ONLINE, mỗi tin một lần, tin quá giờ thì bỏ. Ở “nháp” thì chỉ lưu, chưa đăng.",
    en: "The Zoom tool writes the attendance messages (which class, full or who is absent, who just joined) and hands them over; Linglot posts them word for word in GV LINGLOT ONLINE, each once, and drops one that is too late. In drafts they are only kept.",
  },
  source: ["BS-1 §12"],
  defaultMode: "shadow",
  ownSwitch: true,
  settings: { schema: z.object({}), defaults: {} },
  actions: [],
  observers: [],
  jobs: [],
  intents: [],
});
