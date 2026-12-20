import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineFeature } from "@linglot/core";
import { lapsesLedgerActions } from "./actions.js";
import { FEATURE_ID } from "./engine.js";
import { lapsesLedgerIntents } from "./intents.js";
import { lapsesLedgerJobs } from "./jobs.js";
import { lapsesLedgerMigrations } from "./migrations.js";
import { LAPSES_LEDGER_DEFAULTS, lapsesLedgerSettingsSchema } from "./settings.js";

export { LAPSES_LEDGER_DEFAULTS, lapsesLedgerSettingsSchema, type LapsesLedgerSettings } from "./settings.js";

/** Templates sit in the pack's `templates/` folder, found beside the sources; a release bundle reaches them through the assets root. */
const here = dirname(fileURLToPath(import.meta.url));
const devTemplates = [join(here, "..", "..", "templates", FEATURE_ID), join(here, "..", "..", "..", "templates", FEATURE_ID)].find((p) => existsSync(join(p, "vi", "weekly-list.md")));

/**
 * Lapses ledger (feature architecture §6.2, §1.7; Phase 4 plan, Task 5): every Monday one numbered list for BQL in the control
 * group of the lapse facts the other features recorded (Chương VI), grouped by person, each with the article, the evidence and
 * the date; BQL confirms or dismisses by number and keeps the reason. Facts only, never an amount. It writes only to the
 * management, so it starts in `auto`.
 */
export const lapsesLedger = defineFeature({
  id: FEATURE_ID,
  version: "1.0.0",
  title: { vi: "Sổ việc chưa làm đúng quy chế", en: "Lapses ledger" },
  description: {
    vi: "Sáng thứ 2 lúc 09:00, ban quản lý nhận trong nhóm điều hành một danh sách đánh số các việc giáo viên, trợ giảng chưa làm đúng quy chế (Chương VI) tuần qua, theo từng người, kèm điều quy chế, sự việc và ngày; việc Vinh đã làm thay được ghi rõ. Tuần không có việc nào thì không gửi. Ban quản lý trả lời “xác nhận 1, 3; bỏ 2 vì mất điện” để ghi lại (có đọc lại, chờ “đúng”), hoặc hỏi “tháng này GV nào trễ báo cáo nhiều”. Chỉ ghi sự việc, không bao giờ tính tiền; chỉ ban quản lý xem được.",
    en: "On Monday at 09:00 the management gets a numbered list in the control group of what teachers and assistants did not do as the rules (Chương VI) require last week, by person, with the article, what happened and the date; steps Vinh covered are marked. Nothing is sent on a week with none. The management replies “confirm 1, 3; dismiss 2 because of a power cut” to record them (read back first, waiting for “ok”), or asks “which teacher was late with reports most this month”. Only facts are recorded, never an amount; only the management can see them.",
  },
  source: ["Điều 19", "Điều 20", "Điều 21", "Điều 22"],
  defaultMode: "auto",
  managementOnly: true,
  settings: {
    schema: lapsesLedgerSettingsSchema,
    defaults: LAPSES_LEDGER_DEFAULTS,
    fields: {
      "weekly.weekday": { labelVi: "Ngày gửi danh sách việc chưa làm đúng quy chế (1 = thứ 2 … 7 = chủ nhật)", labelEn: "Day of the lapse list (1 = Monday … 7 = Sunday)", edit: "page" },
      "weekly.at": { labelVi: "Giờ gửi danh sách việc chưa làm đúng quy chế", labelEn: "Time of the lapse list", edit: "page" },
      "weekly.until": { labelVi: "Quá giờ này thì không gửi danh sách nữa", labelEn: "No lapse list after this time", edit: "page" },
      staleWeeks: { labelVi: "Việc chưa quyết định sau bấy nhiêu tuần thì nhắc lại một lần cuối", labelEn: "Weeks before an undecided item is listed one last time", edit: "page" },
      maxItems: { labelVi: "Số việc nhiều nhất trong một danh sách", labelEn: "Most items in one list", edit: "page" },
    },
  },
  actions: lapsesLedgerActions,
  observers: [],
  jobs: lapsesLedgerJobs,
  intents: lapsesLedgerIntents,
  templatesDir: devTemplates ?? `templates/${FEATURE_ID}`,
  migrations: lapsesLedgerMigrations,
});
