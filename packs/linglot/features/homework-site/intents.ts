import type { RuleIntent } from "@linglot/core";

export const homeworkSiteIntents: RuleIntent[] = [
  {
    // "gửi link bài tập cho các nhà lớp B2.11": each child's own link, into that family's group.
    action: "homework.sendLinks",
    feature: "homework-site",
    label: { vi: "Gửi và ghim link bài tập cho các nhà của một lớp", en: "Send the families of a class their homework links, pinned" },
    example: { vi: "gửi link bài tập cho các nhà lớp <lớp>", en: "send the homework links to the families of <class>" },
    command: (a) => ({ vi: `gửi link bài tập cho các nhà lớp ${typeof a.classId === "string" ? a.classId : ""}`, en: `send the homework links to the families of ${typeof a.classId === "string" ? a.classId : ""}` }),
  },
];
