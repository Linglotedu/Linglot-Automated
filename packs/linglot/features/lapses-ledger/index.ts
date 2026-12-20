import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineFeature } from "@linglot/core";
import { lapsesLedgerActions } from "./actions.js";
import { FEATURE_ID } from "./engine.js";
import { lapsesLedgerIntents } from "./intents.js";
import { lapsesLedgerMigrations } from "./migrations.js";
import { LAPSES_LEDGER_DEFAULTS, lapsesLedgerSettingsSchema } from "./settings.js";

export { LAPSES_LEDGER_DEFAULTS, lapsesLedgerSettingsSchema, type LapsesLedgerSettings } from "./settings.js";

/** Templates sit in the pack's `templates/` folder, found beside the sources; a release bundle reaches them through the assets root. */
const here = dirname(fileURLToPath(import.meta.url));
const devTemplates = [join(here, "..", "..", "templates", FEATURE_ID), join(here, "..", "..", "..", "templates", FEATURE_ID)].find((p) => existsSync(join(p, "vi", "list.md")));

/**
 * Lapses ledger (feature architecture §6.2, §1.7): the lapse facts the other features recorded (Chương VI), shown when the
 * management asks and confirmed or dismissed by number, with the reason. Nothing is sent by itself. Facts only, never an
 * amount. It answers only the management, so it starts in `auto`.
 */
export const lapsesLedger = defineFeature({
  id: FEATURE_ID,
  version: "1.0.0",
  title: { vi: "Sổ việc chưa làm đúng quy chế", en: "Lapses ledger" },
  description: {
    vi: "Vinh ghi lại việc giáo viên, trợ giảng chưa làm đúng quy chế (Chương VI), kèm điều quy chế, sự việc và ngày. Vinh không tự gửi danh sách nào: ban quản lý hỏi “tháng này GV nào trễ báo cáo nhiều” thì Vinh trả lời bằng danh sách đánh số, rồi ban quản lý trả lời “xác nhận 1, 3; bỏ 2 vì mất điện” để ghi lại (có đọc lại, chờ “đúng”). Chỉ ghi sự việc, không bao giờ tính tiền; chỉ ban quản lý xem được.",
    en: "Vinh records what teachers and assistants did not do as the rules (Chương VI) require, with the article, what happened and the date. He sends no list by himself: the management asks “which teacher was late with reports most this month”, gets a numbered list, and replies “confirm 1, 3; dismiss 2 because of a power cut” to record the decisions (read back first, waiting for “ok”). Only facts are recorded, never an amount; only the management can see them.",
  },
  source: ["Điều 19", "Điều 20", "Điều 21", "Điều 22"],
  defaultMode: "auto",
  managementOnly: true,
  settings: {
    schema: lapsesLedgerSettingsSchema,
    defaults: LAPSES_LEDGER_DEFAULTS,
    fields: {
      maxItems: { labelVi: "Số việc nhiều nhất trong một danh sách", labelEn: "Most items in one list", edit: "page" },
    },
  },
  actions: lapsesLedgerActions,
  observers: [],
  jobs: [],
  intents: lapsesLedgerIntents,
  templatesDir: devTemplates ?? `templates/${FEATURE_ID}`,
  migrations: lapsesLedgerMigrations,
});
