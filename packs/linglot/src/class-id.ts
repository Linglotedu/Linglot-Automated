import { foldVi, normalizeVi } from "@linglot/core";
import { z } from "zod";

/** A Linglot class code: level A1-C2 plus a number ("B1.10"), or an IELTS class ("IE9"). Always upper case. */
export const CLASS_ID_PATTERN = /^(?:[ABC][12]\.\d+|IE\d+)$/;

/** "1-1" in a group's name. */
export const ONE_TO_ONE = /(?:^|[^\d])1\s*-\s*1(?:[^\d]|$)/u;
/** The same as people say it: "1:1", "1 kèm 1". */
const SAID_ONE_TO_ONE = String.raw`(?<!\d)1\s*(?:[-–—:]|kèm|kem)\s*1(?!\d)`;
/** Words before a learner's name that are no part of it: "B2 Minh Anh", "kèm của bạn Minh Anh". */
const BEFORE_NAME = /^(?:(?:[abc][12]|kèm|kem|học|hoc|của|cua|bạn|ban|em)\s+)+/iu;

/** The learner in the name of a 1-1 group, or of the class as somebody says it: what is left without the class, "1-1" and general words. */
export function learnerIn(name: string): string {
  return normalizeVi(name)
    .replace(new RegExp(SAID_ONE_TO_ONE, "giu"), " ")
    .replace(/(?<![\p{L}\p{N}])(?:[abc][12]\s?\.\s?\d+|ie\s?\d+|ielts|linglot|gv|nhóm|nhom|lớp|lop|riêng|rieng)(?![\p{L}\p{N}])/giu, " ")
    .replace(/[.\-–—_:,;|()]+/gu, " ")
    .replace(/\s+/gu, " ")
    .trim()
    .replace(BEFORE_NAME, "");
}

/** A class of one learner has no code: it is called by the learner's name, "Minh Anh 1-1". */
export const isOneToOne = (id: string): boolean => /^\p{L}[\p{L}\p{N}'’]*(?: [\p{L}\p{N}'’]+){0,5} 1-1$/u.test(id);
export const learnerOf = (id: string): string => id.replace(/ 1-1$/u, "");
/** "MINH ANH" → "Minh Anh". */
export const learnerName = (typed: string): string => typed.split(" ").map((w) => w.charAt(0).toLocaleUpperCase("vi") + w.slice(1).toLocaleLowerCase("vi")).join(" ");
export const oneToOneId = (learner: string): string => `${learnerName(learner)} 1-1`;

export const zClassId = z.string().refine((id) => CLASS_ID_PATTERN.test(id) || isOneToOne(id), "Mã lớp không hợp lệ (ví dụ B1.10, IE9 hoặc Minh Anh 1-1)");

export type ClassId = z.infer<typeof zClassId>;

/** The code people mean by "lớp b1.7", "B1 7", "b1,7", "ie 9", "IELTS 9", "lớp kèm 1-1 Minh Anh"; anything else comes back upper case, unchanged otherwise. */
export function normalClassId(typed: string): string {
  if (new RegExp(SAID_ONE_TO_ONE, "iu").test(typed)) {
    const learner = learnerIn(typed);
    return learner === "" ? "1-1" : oneToOneId(learner);
  }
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
