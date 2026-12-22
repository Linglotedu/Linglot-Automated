
import type { RuleIntent } from "@linglot/core";
import { FEATURE_ID } from "./engine.js";

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const inClass = (a: Record<string, unknown>): { vi: string; en: string } => (a.classId !== undefined ? { vi: ` lớp ${str(a.classId)}`, en: ` in ${str(a.classId)}` } : { vi: "", en: "" });

export const makeUpIntents: RuleIntent[] = [
  {
    // "Khôi kèm 1 buổi", "duyệt kèm bù 2 buổi cho Khôi lớp B1.9"
    action: "makeup.order",
    feature: FEATURE_ID,
    label: { vi: "Chốt số buổi kèm bù", en: "Order make-up lessons" },
    example: { vi: "<tên> lớp <lớp> kèm 1 buổi", en: "<name> in <class> gets 1 make-up lesson" },
    command: (a) =>
      Number(a.lessons) === 0
        ? { vi: `không kèm ${str(a.student)}${inClass(a).vi}`, en: `no make-up lessons for ${str(a.student)}${inClass(a).en}` }
        : { vi: `${str(a.student)}${inClass(a).vi} kèm ${String(a.lessons)} buổi`, en: `${str(a.student)}${inClass(a).en} gets ${String(a.lessons)} make-up lesson` },
  },
  {
    // "không kèm Khôi", "Khôi không cần kèm"
    action: "makeup.order",
    feature: FEATURE_ID,
  },
  {
    // "1 buổi": the answer to "chốt số buổi giúp em ạ", while one student waits for it; nothing otherwise.
    action: "makeup.order",
    feature: FEATURE_ID,
  },
  {
    // "đã kèm Khôi buổi 12"
    action: "makeup.done",
    feature: FEATURE_ID,
    label: { vi: "Báo đã kèm bù", en: "Say a make-up lesson was given" },
    example: { vi: "đã kèm <tên> buổi 12", en: "make-up lesson for <name> is done" },
    command: (a) => ({ vi: `đã kèm ${str(a.student)}${a.session !== undefined ? ` buổi ${String(Number(a.session))}` : ""}`, en: `make-up lesson for ${str(a.student)} is done` }),
  },
];
