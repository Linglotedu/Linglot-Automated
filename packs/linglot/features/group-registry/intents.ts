import { randomUUID } from "node:crypto";
import { cutOriginal, type RuleIntent } from "@linglot/core";
import { CLASS_ID_PATTERN } from "../../src/class-id.js";
import { FEATURE_ID } from "./engine.js";

const CLASS = CLASS_ID_PATTERN.source.slice(1, -1);
const END = String.raw`(?:\s+(?:nhe|a|giup|roi|em|co|chi|vinh))*[\s.!]*$`;
const TOLD = String.raw`^\s*(?:(?:co|chi|em|anh)\s+)?(?:da|vua)\s+(?:trao doi|noi chuyen|noi|bao)\s+(?:voi\s+|cho\s+)?`;
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const classOf = (m: RegExpMatchArray): string => str(m.groups?.cls).toUpperCase();
/** "Minh, An và Hân" → the names. */
const splitNames = (s: string): string[] => s.split(/\s*[,;+&]\s*|\s+(?:và|and)\s+/iu).map((x) => x.trim()).filter((x) => x !== "");
/** The named group of the match, cut from the message as typed. */
const typed = (m: RegExpMatchArray, original: string, group: string): string => {
  const folded = m.groups?.[group];
  const i = folded === undefined ? -1 : m.findIndex((x, k) => k > 0 && x === folded);
  return i < 0 ? "" : cutOriginal(m, original, i);
};
const told = (on: boolean) => (m: RegExpMatchArray, original: string) => {
  const who = typed(m, original, "who");
  return { classId: classOf(m), ...(who !== "" ? { students: splitNames(who) } : {}), on, nonce: randomUUID() };
};

/**
 * Patterns run on folded text (no diacritics, lower case), in Vietnamese and English. Only the read-only list of
 * unmatched groups may run on a guess; a sync or a roster import is only suggested with the exact command.
 */
export const registryIntents: RuleIntent[] = [
  {
    action: "family.voice",
    feature: FEATURE_ID,
    patterns: [
      new RegExp(String.raw`${TOLD}(?:(?:phu huynh|cac gia dinh|gia dinh|cac nha)\s+)?(?:ca\s+)?lop\s+(?<cls>${CLASS})${END}`, "i"),
      new RegExp(String.raw`${TOLD}(?:phu huynh|gia dinh|cac nha|nha|bo me|me)\s+(?:(?:cua|ban|em)\s+)*(?<who>.+?)\s+lop\s+(?<cls>${CLASS})${END}`, "i"),
      new RegExp(String.raw`^\s*nhan\s+(?:tin\s+)?lai\s+(?:cho\s+)?(?:(?:cac nha|ca)\s+)?lop\s+(?<cls>${CLASS})${END}`, "i"),
      new RegExp(String.raw`^\s*nhan\s+(?:tin\s+)?lai\s+(?:cho\s+)?(?:nha|gia dinh|phu huynh)\s+(?<who>.+?)\s+lop\s+(?<cls>${CLASS})${END}`, "i"),
      new RegExp(String.raw`^\s*write\s+to\s+the\s+family\s+of\s+(?<who>.+?)\s+in\s+(?:class\s+)?(?<cls>${CLASS})\s+again[\s.!]*$`, "i"),
      new RegExp(String.raw`^\s*write\s+to\s+the\s+families\s+(?:of|in)\s+(?:class\s+)?(?<cls>${CLASS})\s+again[\s.!]*$`, "i"),
      new RegExp(String.raw`^\s*(?:the\s+)?famil(?:y|ies)\s+of\s+(?<who>.+?)\s+in\s+(?:class\s+)?(?<cls>${CLASS})\s+(?:has|have)\s+been\s+told[\s.!]*$`, "i"),
      new RegExp(String.raw`^\s*(?:all\s+)?(?:the\s+)?families\s+(?:of|in)\s+(?:class\s+)?(?<cls>${CLASS})\s+have\s+been\s+told[\s.!]*$`, "i"),
    ],
    args: told(true),
    label: { vi: "Ngừng nhắn hoặc nhắn lại một nhà", en: "Stop writing to a family, or write again" },
    example: { vi: "ngừng nhắn nhà Minh lớp B1.9", en: "stop writing to the family of Minh in B1.9" },
    triggers: ["ngung nhan nha", "nhan lai nha", "stop writing to the family of"],
    command: (a) => {
      const cls = str(a.classId);
      const who = Array.isArray(a.students) && a.students.length > 0 ? (a.students as string[]).join(", ") : undefined;
      if (a.on === false) return who ? { vi: `ngừng nhắn nhà ${who} lớp ${cls}`, en: `stop writing to the family of ${who} in ${cls}` } : { vi: `ngừng nhắn các nhà lớp ${cls}`, en: `stop writing to the families of ${cls}` };
      return who ? { vi: `nhắn lại nhà ${who} lớp ${cls}`, en: `write to the family of ${who} in ${cls} again` } : { vi: `nhắn lại các nhà lớp ${cls}`, en: `write to the families of ${cls} again` };
    },
  },
  {
    action: "family.voice",
    feature: FEATURE_ID,
    patterns: [
      new RegExp(String.raw`^\s*(?:ngung|thoi|dung)\s+nhan\s+(?:tin\s+)?(?:cho\s+)?(?:(?:cac nha|ca)\s+)?lop\s+(?<cls>${CLASS})${END}`, "i"),
      new RegExp(String.raw`^\s*(?:ngung|thoi|dung)\s+nhan\s+(?:tin\s+)?(?:cho\s+)?(?:nha|gia dinh|phu huynh)\s+(?<who>.+?)\s+lop\s+(?<cls>${CLASS})${END}`, "i"),
      new RegExp(String.raw`^\s*stop\s+writing\s+to\s+the\s+family\s+of\s+(?<who>.+?)\s+in\s+(?:class\s+)?(?<cls>${CLASS})[\s.!]*$`, "i"),
      new RegExp(String.raw`^\s*stop\s+writing\s+to\s+the\s+families\s+(?:of|in)\s+(?:class\s+)?(?<cls>${CLASS})[\s.!]*$`, "i"),
    ],
    args: told(false),
  },
  {
    action: "registry.addGroups",
    feature: FEATURE_ID,
    patterns: [
      new RegExp(String.raw`^\s*(?:them|xac nhan)\s+(?:(?:tat ca\s+)?(?:cac\s+)?)nhom\s+(?:cua\s+)?lop\s+(?<cls>${CLASS})${END}`, "i"),
      /^\s*(?:them|xac nhan)\s+nhom\s+(?<name>\S.*?)[\s.!]*$/i,
      new RegExp(String.raw`^\s*add\s+(?:the\s+)?groups?\s+of\s+(?:class\s+)?(?<cls>${CLASS})[\s.!]*$`, "i"),
      /^\s*add\s+(?:the\s+)?group\s+(?<name>\S.*?)[\s.!]*$/i,
    ],
    args: (m, original) => (m.groups?.cls !== undefined ? { classId: classOf(m), nonce: randomUUID() } : { name: typed(m, original, "name"), nonce: randomUUID() }),
    label: { vi: "Thêm nhóm của một lớp", en: "Add a class's groups" },
    example: { vi: "thêm nhóm lớp B1.9", en: "add the groups of B1.9" },
    triggers: ["them nhom lop", "xac nhan nhom lop", "add the groups of"],
    command: (a) => (a.classId !== undefined ? { vi: `thêm nhóm lớp ${str(a.classId)}`, en: `add the groups of ${str(a.classId)}` } : { vi: `thêm nhóm ${str(a.name)}`, en: `add the group ${str(a.name)}` }),
  },
  {
    action: "registry.dropGroup",
    feature: FEATURE_ID,
    patterns: [/^\s*(?:bo|xoa|go)\s+nhom\s+(?<name>\S.*?)[\s.!]*$/i, /^\s*remove\s+(?:the\s+)?group\s+(?<name>\S.*?)[\s.!]*$/i],
    args: (m, original) => ({ name: typed(m, original, "name"), nonce: randomUUID() }),
    label: { vi: "Bỏ một nhóm", en: "Remove a group" },
    example: { vi: "bỏ nhóm B1.9 Nguyễn An", en: "remove the group B1.9 Nguyễn An" },
    triggers: ["bo nhom", "remove the group"],
    command: (a) => ({ vi: `bỏ nhóm ${str(a.name)}`, en: `remove the group ${str(a.name)}` }),
  },
  {
    action: "registry.setGroup",
    feature: FEATURE_ID,
    patterns: [
      new RegExp(String.raw`^\s*nhom\s+(?<name>\S.*?)\s+la\s+(?:nhom\s+)?(?:rieng\s+)?cua\s+(?:(?:ban|em|be|nha)\s+)*(?<who>\S.*?)\s+lop\s+(?<cls>${CLASS})${END}`, "i"),
      new RegExp(String.raw`^\s*(?:the\s+)?group\s+(?<name>\S.*?)\s+is\s+(?:for|the\s+private\s+group\s+of)\s+(?<who>\S.*?)\s+in\s+(?:class\s+)?(?<cls>${CLASS})[\s.!]*$`, "i"),
      new RegExp(String.raw`^\s*nhom\s+(?<name>\S.*?)\s+la\s+nhom\s+(?<kind>giao vien|gv|chinh)\s+(?:cua\s+)?(?:lop\s+)?(?<cls>${CLASS})${END}`, "i"),
      new RegExp(String.raw`^\s*(?:the\s+)?group\s+(?<name>\S.*?)\s+is\s+the\s+(?<kind>teacher|main)\s+group\s+of\s+(?:class\s+)?(?<cls>${CLASS})[\s.!]*$`, "i"),
    ],
    args: (m, original) => ({ name: typed(m, original, "name"), kind: m.groups?.who !== undefined ? "private" : ["chinh", "main"].includes(str(m.groups?.kind)) ? "main" : "teachers", ...(m.groups?.who !== undefined ? { student: typed(m, original, "who") } : {}), classId: classOf(m), nonce: randomUUID() }),
    label: { vi: "Gắn nhóm vào lớp", en: "Say which class a group is for" },
    example: { vi: "nhóm Cô Lan và Vinh là nhóm giáo viên lớp B1.9", en: "the group Cô Lan và Vinh is the teacher group of B1.9" },
    triggers: ["la nhom giao vien lop", "is the teacher group of"],
    command: (a) => a.kind === "private"
      ? { vi: `nhóm ${str(a.name)} là của bạn ${str(a.student)} lớp ${str(a.classId)}`, en: `the group ${str(a.name)} is for ${str(a.student)} in ${str(a.classId)}` }
      : ({ vi: `nhóm ${str(a.name)} là nhóm ${a.kind === "main" ? "chính" : "giáo viên"} lớp ${str(a.classId)}`, en: `the group ${str(a.name)} is the ${a.kind === "main" ? "main" : "teacher"} group of ${str(a.classId)}` }),
  },
  {
    action: "registry.sync",
    feature: FEATURE_ID,
    patterns: [/\bdong bo nhom\b/, /\bsync (?:the )?groups?\b/],
    args: () => ({ nonce: randomUUID() }),
    label: { vi: "Đồng bộ nhóm", en: "Sync groups" },
    example: { vi: "đồng bộ nhóm", en: "sync groups" },
    triggers: ["dong bo nhom", "sync groups", "sync"],
  },
  {
    action: "registry.listUnmatched",
    feature: FEATURE_ID,
    patterns: [/\bnhom chua khop\b/, /\bunmatched(?: groups?)?\b/],
    args: () => ({ nonce: randomUUID() }),
    label: { vi: "Nhóm chưa khớp", en: "Unmatched groups" },
    example: { vi: "nhóm chưa khớp", en: "unmatched groups" },
    triggers: ["nhom chua khop", "unmatched groups", "unmatched"],
    guess: () => ({ nonce: randomUUID() }),
  },
  {
    action: "registry.importRoster",
    feature: FEATURE_ID,
    patterns: [
      new RegExp(String.raw`\bnhap danh sach\s+(?:lop\s+)?(${CLASS})\b`, "i"),
      new RegExp(String.raw`\bimport (?:the )?(?:class )?(?:list|roster)\s+(?:(?:of|for)\s+)?(?:class\s+)?(${CLASS})\b`, "i"),
    ],
    args: (m) => ({ classId: (m[1] as string).toUpperCase(), nonce: randomUUID() }),
    label: { vi: "Nhập danh sách lớp", en: "Import a class list" },
    example: { vi: "nhập danh sách B2.2", en: "import list B2.2" },
    triggers: ["nhap danh sach", "import list"],
    command: (a) => ({ vi: `nhập danh sách ${String(a.classId)}`, en: `import list ${String(a.classId)}` }),
  },
];
