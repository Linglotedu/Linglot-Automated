import { randomUUID } from "node:crypto";
import type { RuleIntent } from "@linglot/core";
import { COUNT_ONLY, DECLINE, DONE, ORDER, wordsOf, type Words } from "./parse.js";
import { FEATURE_ID } from "./engine.js";

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const who = (w: Words): Record<string, string> => ({ ...(w.name !== undefined ? { student: w.name } : {}), ...(w.classId !== undefined ? { classId: w.classId } : {}) });
const inClass = (a: Record<string, unknown>): { vi: string; en: string } => (a.classId !== undefined ? { vi: ` lớp ${str(a.classId)}`, en: ` in ${str(a.classId)}` } : { vi: "", en: "" });

export const makeUpIntents: RuleIntent[] = [
  {
    // "Khôi kèm 1 buổi", "duyệt kèm bù 2 buổi cho Khôi lớp B1.9"
    action: "makeup.order",
    feature: FEATURE_ID,
    patterns: ORDER,
    args: (m, original) => {
      const w = wordsOf(m, original);
      return { ...who(w), lessons: w.count ?? 0, nonce: randomUUID() };
    },
    label: { vi: "Chốt số buổi kèm bù", en: "Order make-up lessons" },
    example: { vi: "<tên> lớp <lớp> kèm 1 buổi", en: "<name> in <class> gets 1 make-up lesson" },
    triggers: [],
    command: (a) =>
      Number(a.lessons) === 0
        ? { vi: `không kèm ${str(a.student)}${inClass(a).vi}`, en: `no make-up lessons for ${str(a.student)}${inClass(a).en}` }
        : { vi: `${str(a.student)}${inClass(a).vi} kèm ${String(a.lessons)} buổi`, en: `${str(a.student)}${inClass(a).en} gets ${String(a.lessons)} make-up lesson` },
  },
  {
    // "không kèm Khôi", "Khôi không cần kèm"
    action: "makeup.order",
    feature: FEATURE_ID,
    patterns: DECLINE,
    args: (m, original) => ({ ...who(wordsOf(m, original)), lessons: 0, nonce: randomUUID() }),
  },
  {
    // "1 buổi": the answer to "chốt số buổi giúp em ạ", while one student waits for it; nothing otherwise.
    action: "makeup.order",
    feature: FEATURE_ID,
    patterns: COUNT_ONLY,
    args: (m, original) => ({ lessons: wordsOf(m, original).count ?? 0, bare: true, nonce: randomUUID() }),
  },
  {
    // "đã kèm Khôi buổi 12"
    action: "makeup.done",
    feature: FEATURE_ID,
    patterns: DONE,
    args: (m, original) => {
      const w = wordsOf(m, original);
      return { ...who(w), ...(w.n !== undefined ? { session: w.n } : {}), ...(w.count !== undefined ? { lessons: w.count } : {}), ...(w.all ? { all: true } : {}), nonce: randomUUID() };
    },
    label: { vi: "Báo đã kèm bù", en: "Say a make-up lesson was given" },
    example: { vi: "đã kèm <tên> buổi 12", en: "make-up lesson for <name> is done" },
    triggers: [],
    command: (a) => ({ vi: `đã kèm ${str(a.student)}${a.session !== undefined ? ` buổi ${String(Number(a.session))}` : ""}`, en: `make-up lesson for ${str(a.student)} is done` }),
  },
];
