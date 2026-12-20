import { defineFeature } from "@linglot/core";
import { RESULTS_IMPORT_DEFAULTS, resultsImportSettingsSchema } from "./settings.js";

export const FEATURE_ID = "results-import";

/** Registered empty so the shared files are settled; its behaviour is task T8 of the operating plan. */
export const resultsImport = defineFeature({
  id: FEATURE_ID,
  version: "0.1.0",
  title: { vi: "Điểm từ K12 và web LINGLOT", en: "Results from K12 and the LINGLOT web page" },
  description: {
    vi: "Nhắc cô Hiền mở K12 và web LINGLOT, đọc ảnh hoặc bảng kết quả cô gửi và ghi điểm cho từng lớp. Phần này đang được xây dựng: chưa làm gì cho tới bản sau.",
    en: "Reminds cô Hiền to open K12 and the LINGLOT web page, reads the screenshots or tables she sends and records the marks of each class. Being built: it does nothing until a later version.",
  },
  source: ["BS-1"],
  defaultMode: "shadow",
  settings: { schema: resultsImportSettingsSchema, defaults: RESULTS_IMPORT_DEFAULTS },
});
