
import type { RuleIntent } from "@linglot/core";
import { FEATURE_ID } from "./engine.js";
const str = (v: unknown): string => (typeof v === "string" ? v : "");

/** The names of the actions, for read-backs and the guide. */
export const registryIntents: RuleIntent[] = [
  {
    action: "family.voice",
    feature: FEATURE_ID,
    label: { vi: "Ngừng nhắn hoặc nhắn lại một nhà", en: "Stop writing to a family, or write again" },
    example: { vi: "ngừng nhắn nhà Minh lớp B1.9", en: "stop writing to the family of Minh in B1.9" },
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
  },
  {
    action: "registry.addGroups",
    feature: FEATURE_ID,
    label: { vi: "Thêm nhóm của một lớp", en: "Add a class's groups" },
    example: { vi: "thêm nhóm lớp B1.9", en: "add the groups of B1.9" },
    command: (a) => (a.classId !== undefined ? { vi: `thêm nhóm lớp ${str(a.classId)}`, en: `add the groups of ${str(a.classId)}` } : { vi: `thêm nhóm ${str(a.name)}`, en: `add the group ${str(a.name)}` }),
  },
  {
    action: "registry.dropGroup",
    feature: FEATURE_ID,
    label: { vi: "Bỏ một nhóm", en: "Remove a group" },
    example: { vi: "bỏ nhóm B1.9 Nguyễn An", en: "remove the group B1.9 Nguyễn An" },
    command: (a) => ({ vi: `bỏ nhóm ${str(a.name)}`, en: `remove the group ${str(a.name)}` }),
  },
  {
    action: "registry.setGroup",
    feature: FEATURE_ID,
    label: { vi: "Gắn nhóm vào lớp", en: "Say which class a group is for" },
    example: { vi: "nhóm Cô Lan và Vinh là nhóm giáo viên lớp B1.9", en: "the group Cô Lan và Vinh is the teacher group of B1.9" },
    command: (a) => a.kind === "private"
      ? { vi: `nhóm ${str(a.name)} là của bạn ${str(a.student)} lớp ${str(a.classId)}`, en: `the group ${str(a.name)} is for ${str(a.student)} in ${str(a.classId)}` }
      : ({ vi: `nhóm ${str(a.name)} là nhóm ${a.kind === "main" ? "chính" : "giáo viên"} lớp ${str(a.classId)}`, en: `the group ${str(a.name)} is the ${a.kind === "main" ? "main" : "teacher"} group of ${str(a.classId)}` }),
  },
  {
    action: "registry.sync",
    feature: FEATURE_ID,
    label: { vi: "Đồng bộ nhóm", en: "Sync groups" },
    example: { vi: "đồng bộ nhóm", en: "sync groups" },
  },
  {
    action: "registry.listUnmatched",
    feature: FEATURE_ID,
    label: { vi: "Nhóm chưa khớp", en: "Unmatched groups" },
    example: { vi: "nhóm chưa khớp", en: "unmatched groups" },
  },
  {
    action: "registry.importRoster",
    feature: FEATURE_ID,
    label: { vi: "Nhập danh sách lớp", en: "Import a class list" },
    example: { vi: "nhập danh sách B2.2", en: "import list B2.2" },
    command: (a) => ({ vi: `nhập danh sách ${String(a.classId)}`, en: `import list ${String(a.classId)}` }),
  },
];
