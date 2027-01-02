import { randomUUID } from "node:crypto";
import { z } from "zod";
import { biMessage, defineAction, type ActionCtx, type ActionResult, type AnyActionDef, type Bi } from "@linglot/core";
import { zClassId, zSaidClass } from "../../src/class-id.js";
import { needCtx, type Ctx } from "../../src/common.js";
import { notDone, saidBy, staffTool } from "../../src/coping.js";
import { relay } from "../../src/conversation/handoff.js";
import { findStudent } from "../../src/student-person.js";
import { FEATURE_ID, onItsWay, stillNeeds } from "./links.js";

/**
 * "Vinh gửi link bài tập cho các nhà lớp B2.11 giúp cô": each child's own link goes to the top of that family's group, once a teacher has seen whom it goes to and
 * what it says. A link opens the child's own pages at once, so it goes nowhere else: he names the children, never a link, and what holds the links stays in memory.
 */

const SEND = "homework.sendLinks";
const SEND_NOW = "homework.sendLinks.send";

const nonce = z.string().min(1).default(() => randomUUID());
const PERMISSION = ["role:bql", "role:admin", "role:gv(own-class)", "role:ta(own-class)"] as const;
/** Where classes, students and PINs are looked after. */
const TEACHERS = "teach.linglot.vn";
const list = (l: { name: string }[]): string => l.map((x) => x.name).join(", ");

const linkArgs = z.object({ classId: zSaidClass, students: z.array(z.string().min(1).max(100)).max(40).default([]), again: z.boolean().default(false), nonce });
type LinkArgs = z.infer<typeof linkArgs>;
type Child = { id: string; name: string };
/** `has`: the family has this very link already, and it is to stand at the top of the group (again). */
type Plan = { ok: true; send: (Child & { has: boolean })[]; had: Child[]; noGroup: Child[]; notThere: { name: string }[]; shared: boolean } | { ok: false; result: ActionResult };

/** The group a link may go to: the family's own, where he may write. */
const groupOf = (ctx: Ctx, id: string): string | undefined => (ctx.pack.families.isOn(id) ? ctx.pack.families.familyOf(id)?.threadId : undefined);

/** Who gets a link, by what the site said last: the children named, or the class, but for those whose family has this very link at the top of its group already. */
function planOf(ctx: Ctx, a: LinkArgs): Plan {
  const no = (vi: string, en: string, why: string, need?: string): Plan => ({ ok: false, result: notDone({ vi, en }, { why, ...(need === undefined ? {} : { need }), keep: false }) });
  const there = ctx.pack.site.linksOf(a.classId);
  if (there === undefined || there.state === "silent") return no("Trang bài tập chưa trả lời nên {{me}} chưa lấy được link ạ. {{You}} nhắn lại {{me}} sau vài phút giúp {{me}} nhé.", "The homework site has not answered, so I have no links yet. Please ask me again in a few minutes.", "trang bài tập không trả lời", "nhắn lại sau vài phút");
  if (there.state === "none") return no(`Lớp ${a.classId} chưa có trên trang bài tập ạ. Quản lý thêm lớp ở ${TEACHERS} thì {{me}} gửi link được ngay.`, `${a.classId} is not on the homework site yet. Once the management has added it at ${TEACHERS} I can send the links.`, "lớp chưa có trên trang bài tập", `quản lý thêm lớp ở ${TEACHERS}`);
  const asked = new Map<string, string>();
  for (const name of a.students) {
    const f = findStudent(ctx, a.classId, name);
    if (!f.ok) return { ok: false, result: f.result };
    asked.set(f.student.id, f.student.name);
  }
  const children = asked.size > 0 ? [...asked].map(([id, name]) => ({ id, name })) : ctx.pack.students.list(a.classId).map((s) => ({ id: s.id, name: s.name }));
  const plan = { ok: true as const, send: [] as (Child & { has: boolean })[], had: [] as Child[], noGroup: [] as Child[], notThere: [] as { name: string }[], shared: there.shared };
  for (const c of children) {
    const [link, group] = [there.links.get(c.id), groupOf(ctx, c.id)];
    const needs = link === undefined || group === undefined ? undefined : stillNeeds(ctx, { threadId: group, studentId: c.id, link, again: a.again });
    if (link === undefined) plan.notThere.push(c);
    else if (group === undefined) plan.noGroup.push(c);
    else if (needs === undefined) plan.had.push(c);
    else plan.send.push({ ...c, has: needs.has });
  }
  return plan;
}

/** Those who get none, and why; for the question and for the answer when nobody is left. */
function restOf(p: Extract<Plan, { ok: true }>): Bi {
  const said = (l: { name: string }[], vi: string, en: string): Bi[] => (l.length > 0 ? [{ vi: `${list(l)} ${vi}`, en: `${list(l)} ${en}` }] : []);
  const all = [
    ...said(p.had, "có link này rồi nên {{me}} không gửi lại", "already have this link, so I leave them out"),
    ...said(p.noGroup, "chưa có nhóm riêng để {{me}} gửi vào", "have no group of their own I can write in"),
    ...said(p.notThere, "chưa có trên trang bài tập", "are not on the homework site yet"),
  ];
  return { vi: all.map((x) => ` ${x.vi}.`).join(""), en: all.map((x) => ` ${x.en}.`).join("") };
}

const noteFor = (ctx: Ctx, name: string, link: string): string => ctx.templates.render("note", { name, host: ctx.pack.site.host(), link }, "vi");

/** What he asks before anything goes: whom it goes to, the words, and what stands in the way. */
function questionOf(ctx: Ctx, classId: string, p: Extract<Plan, { ok: true }>): Bi {
  const words = noteFor(ctx, p.send[0]?.name ?? "", `${ctx.pack.site.host()}/…`).replace(/\s*\n\s*/gu, " ");
  const rest = restOf(p);
  // With one PIN for all, a child gets into the pages of another by a name; and the day it goes, every link sent before is dead.
  const shared: Bi = p.shared
    ? { vi: ` Lớp đang dùng chung một PIN: bỏ PIN chung thì các link này hết dùng được, nên {{you}} bỏ PIN chung ở ${TEACHERS} trước rồi hãy gửi thì hơn.`, en: ` The class shares one PIN: once that is gone these links stop working, so better remove it at ${TEACHERS} first.` }
    : { vi: "", en: "" };
  const what: Bi = p.send.every((c) => c.has)
    ? { vi: "ghim link bài tập riêng của từng bạn lên đầu nhóm riêng của nhà bạn đó", en: "pin each child's own homework link to the top of that family's group" }
    : { vi: "gửi link bài tập riêng của từng bạn vào nhóm riêng của nhà bạn đó và ghim lên đầu nhóm", en: "send each child's own homework link into that family's group and pin it to the top" };
  return {
    vi: `{{Me}} ${what.vi} nhé ạ? Lớp ${classId}, ${p.send.length} bạn: ${list(p.send)}. Tin là: “${words}”${shared.vi}${rest.vi}`,
    en: `Shall I ${what.en}? ${classId}, ${p.send.length} children: ${list(p.send)}. The message: “${words}”${shared.en}${rest.en}`,
  };
}

const nowArgs = z.object({ classId: zClassId, students: z.array(z.object({ id: z.string().min(1), name: z.string().min(1) })).min(1).max(80), question: z.object({ vi: z.string(), en: z.string() }), again: z.boolean(), by: z.string().min(1), nonce });
type NowArgs = z.infer<typeof nowArgs>;

/** The links are asked for once more: a PIN may have been changed while the question stood open. */
async function sendNow(actx: ActionCtx, a: NowArgs): Promise<ActionResult> {
  const ctx = needCtx(actx);
  const there = await ctx.pack.site.readLinks(a.classId);
  if (there.state !== "ok") return notDone({ vi: "Trang bài tập vừa không trả lời nên {{me}} chưa gửi link nào ạ. {{You}} nhắn lại {{me}} sau vài phút giúp {{me}} nhé.", en: "The homework site did not answer just now, so I have sent no link. Please ask me again in a few minutes." }, { why: "trang bài tập không trả lời", need: "nhắn lại sau vài phút", keep: false });
  const [sent, left]: [Child[], Child[]] = [[], []];
  let at: Date | undefined;
  let had = true;
  const by = { zaloId: a.by, threadId: actx.requester.kind === "person" ? actx.requester.threadId : a.by };
  for (const c of a.students) {
    const [link, threadId] = [there.links.get(c.id), groupOf(ctx, c.id)];
    if (link === undefined || threadId === undefined) {
      left.push(c);
      continue;
    }
    const needs = stillNeeds(ctx, { threadId, studentId: c.id, link, again: a.again });
    if (needs !== undefined) {
      // Who has it already needs no message where he may not pin, unless they lost it.
      const words = needs.has && !a.again ? {} : { text: ctx.templates.render("link", { name: c.name, classId: a.classId, link }, "vi") };
      const out = relay(ctx, { threadId, by: a.by, key: `${FEATURE_ID}:link:${c.id}:${a.nonce}`, ...words, pin: { text: noteFor(ctx, c.name, link), ...(needs.note !== undefined ? { note: needs.note } : {}) } });
      if (!out.ok || out.id === "") {
        left.push(c);
        continue;
      }
      if (actx.mode !== "shadow") onItsWay(ctx, { outboxId: out.id, request: a.nonce, studentId: c.id, link, by });
      at = out.at;
      had &&= needs.has;
    }
    // Needing nothing any more it is there as well: somebody else had it sent while the question stood open.
    sent.push(c);
  }
  const trial: Bi = actx.mode === "shadow" ? { vi: "(Chế độ thử: chưa gửi gì, chỉ lưu bản nháp.) ", en: "(Trial mode: nothing was sent, only drafts were kept.) " } : { vi: "", en: "" };
  const later: Bi = at === undefined ? { vi: "", en: "" } : { vi: " Đang giờ im lặng nên sáng mai tin mới đi.", en: " It is quiet hours, so they go in the morning." };
  const not: Bi = left.length === 0 ? { vi: "", en: "" } : { vi: ` Chưa gửi được cho ${list(left)}.`, en: ` Not sent: ${list(left)}.` };
  const did: Bi = had ? { vi: "ghim link trong", en: "pinned the link in" } : { vi: "gửi link vào", en: "sent the link to" };
  // Whether a group lets him pin only shows once it is done.
  const pins: Bi = actx.mode === "shadow" ? { vi: "", en: "" } : { vi: " Nhóm nào không cho ghim thì {{me}} báo {{you}}.", en: " I will tell you which groups do not let me pin." };
  return biMessage({
    vi: `${trial.vi}{{Me}} ${did.vi} nhóm riêng của ${sent.length} bạn lớp ${a.classId} rồi ạ: ${list(sent)}.${pins.vi}${later.vi}${not.vi}`,
    en: `${trial.en}I ${did.en} the groups of ${sent.length} children of ${a.classId}: ${list(sent)}.${pins.en}${later.en}${not.en}`,
  });
}

/** Step two, reached only through `homework.sendLinks`: whoever asked has seen the list. */
const sendNowAction = defineAction({
  id: SEND_NOW,
  feature: FEATURE_ID,
  args: nowArgs,
  permission: [...PERMISSION],
  scope: (a) => a.classId,
  internal: true,
  idempotencyKey: (a) => a.nonce,
  requiresApproval: (a) => ({ zaloIds: [a.by] }),
  describeVi: (a) => a.question.vi,
  describeEn: (a) => a.question.en,
  run: sendNow,
});

async function sendLinks(actx: ActionCtx, a: LinkArgs): Promise<ActionResult> {
  const ctx = needCtx(actx);
  const r = actx.requester;
  if (r.kind !== "person") return {};
  await ctx.pack.site.readLinks(a.classId);
  const p = planOf(ctx, a);
  if (!p.ok) return p.result;
  if (p.send.length === 0) return biMessage({ vi: `Lớp ${a.classId} không còn nhà nào cần gửi link ạ.${restOf(p).vi}`, en: `Nobody in ${a.classId} still needs the link.${restOf(p).en}` });
  const out = await ctx.pack.run({ action: SEND_NOW, args: { classId: a.classId, students: p.send.map(({ id, name }) => ({ id, name })), question: questionOf(ctx, a.classId, p), again: a.again, by: r.zaloId, nonce: a.nonce }, requester: r, reason: actx.reason });
  if (out.status === "awaiting_confirmation") return { ...biMessage({ vi: "{{Me}} vừa nhắn riêng {{you}} danh sách các nhà sẽ nhận link. {{You}} trả lời “đúng” ở đó thì {{me}} gửi.", en: "I have sent you the list of families by direct message. Reply “ok” there and I will send the links." }), data: { askCode: out.askCode } };
  return out.messageVi !== undefined ? saidBy(out) : notDone({ vi: "{{Me}} chưa gửi được link ạ.", en: "I could not send the links." }, { why: `lệnh không chạy (${out.status})` });
}

const sendLinksAction = staffTool(defineAction({
  id: SEND,
  feature: FEATURE_ID,
  reach: "class",
  permission: [...PERMISSION],
  description: {
    vi: "Gửi và ghim link vào thẳng trang bài tập (study.linglot.vn) cho các nhà của một lớp: mỗi nhà một ghi chú ở đầu nhóm riêng, link chỉ dùng cho con nhà đó. {{Me}} đọc lại danh sách và chờ “đúng” rồi mới gửi; nhà nào có link ở đó rồi thì thôi, mới có trong tin thì chỉ ghim. students: chỉ ghi khi người ta nêu tên bạn; again: true khi nhà mất link, phải gửi lại (bảo ghim lại thì không).",
    en: "Sends each family of a class the child's own link to the homework site (study.linglot.vn) and pins it: one note at the top of the family's group. I read back the list and wait for “ok”; whoever has the link there already is left out, whoever has it only in a message gets the note. students: only when children are named; again: true when a family lost the link and it is to be sent once more (not for pinning it again).",
  },
  examples: [
    { vi: "Vinh gửi link bài tập cho các nhà lớp B2.11 giúp cô", en: "send the homework links to the families of B2.11" },
    { vi: "nhà An mất link rồi, em gửi lại nhé", en: "An's family lost the link, please send it again" },
    { vi: "em ghim link bài tập cho nhà An, Minh nhé", en: "pin the homework link for An and Minh" },
  ],
  args: linkArgs,
  scope: (a: LinkArgs) => a.classId,
  prepare: async (a, feature) => void (await (feature as Ctx).pack.site.readLinks(a.classId)),
  readBack: (a, feature) => {
    const ctx = feature as Ctx;
    const p = planOf(ctx, a);
    return p.ok && p.send.length > 0 ? questionOf(ctx, a.classId, p) : undefined;
  },
  // The first step only finds who gets one; the question is the one of step two.
  noConfirm: true,
  idempotencyKey: (a: LinkArgs) => a.nonce,
  describeVi: (a: LinkArgs) => `gửi link bài tập cho các nhà lớp ${a.classId}`,
  describeEn: (a: LinkArgs) => `send the homework links to the families of ${a.classId}`,
  run: sendLinks,
}));

export const homeworkSiteActions: AnyActionDef[] = [sendLinksAction, sendNowAction];
