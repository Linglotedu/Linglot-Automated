import { foldVi } from "@linglot/core";
import { z } from "zod";

/** A Linglot class code: level A1-C2 plus a number ("B1.10"), or an IELTS class ("IE9"). Always upper case. */
export const CLASS_ID_PATTERN = /^(?:[ABC][12]\.\d+|IE\d+)$/;

export const zClassId = z.string().regex(CLASS_ID_PATTERN, "Mã lớp không hợp lệ (ví dụ B1.10 hoặc IE9)");

export type ClassId = z.infer<typeof zClassId>;

/** The code people mean by "lớp b1.7", "B1 7", "b1,7", "ie 9", "IELTS 9"; anything else comes back upper case, unchanged otherwise. */
export function normalClassId(typed: string): string {
  const s = typed.normalize("NFC").trim().replace(/^(?:lớp|lop|class)\s+/iu, "").replace(/[\s.,;:!?]+$/u, "").toUpperCase();
  const level = /^([ABC][12])\s*[.,\-_\s]\s*0*(\d+)$/u.exec(s);
  if (level) return `${level[1] as string}.${level[2] as string}`;
  const ielts = /^IE(?:LTS)?\s*[.,\-_]?\s*0*(\d+)$/u.exec(s);
  return ielts ? `IE${ielts[1] as string}` : s.replace(/\s+/gu, " ");
}

/** What stands for all classes where a tool takes that. */
export const EVERY_CLASS = "tất cả";

/** The word for all classes, however it was filled in: "tất cả", "tất cả các lớp", "cả trung tâm", "all". */
export const saysEveryClass = (said: string): boolean => /^(?:(?:tat ca|moi|ca|toan|toan bo)(?: cac)?(?: (?:lop|trung tam))?|cac lop|trung tam|all|every class|all classes)$/u.test(foldVi(said).trim());

/**
 * A class as a person or the conversation says it, for the tools of the staff: written any way, never refused here. A code that
 * cannot exist is answered by the tool itself, with the closest classes (`staffTool` in coping.ts).
 */
export const zSaidClass = z.string().min(1).max(40).transform(normalClassId);
