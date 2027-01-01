import { z } from "zod";
import { biMessage, defineAction, type ActionCtx, type ActionResult, type AnyActionDef, type Bi, type Requester } from "@linglot/core";
import { normalClassId, zClassId } from "../../src/class-id.js";
import { hearClass, messageOf, notDone, staffTool, together, unknownClass } from "../../src/coping.js";
import { levelOf, LEVELS } from "../../src/domain/classes.js";
import { KEEP_ACTION } from "../../src/domain/notes.js";
import { namesSpeaker, pickStaff, staffCandidates, staffMeant } from "../../src/staff-person.js";
import { contentWords } from "../../src/words.js";
import { audienceText, classesIn, endAfterDays, endInWords, factLine, untilText } from "./facts.js";
import { ctxOf, dayMonth, endOf, FEATURE_ID, nonce, STAFF, type Ctx, type Facet, type Outcome } from "./model.js";
import { ADJUSTABLE } from "./adjustable.js";
import { metBy, readTold, saidOnly, settingMeant, wordsOf, type Told } from "./told.js";

/**
 * What he is told, in one tool: something to know, to change, to drop, or how to work. He passes on one sentence; a small call sorts it (told.ts), and
 * the code decides who may say it, what it takes the place of and where it is kept. The answer says what became of it: kept, or only written down.
 */

const done = <T>(v: T): Promise<T> => Promise.resolve(v);

/** An outcome of the notebook as a tool gives it back. */
export const result = (o: Outcome): ActionResult => ({
  ...(o.silent ? {} : biMessage(o.reply)),
  data: {
    ok: o.ok, ...(o.why !== undefined ? { why: o.why } : {}), ...(o.need !== undefined ? { need: o.need } : {}), ...o.facts, ...(o.keep === false ? { keep: false } : {}), ...(o.id !== undefined ? { id: o.id } : {}), ...(o.silent ? { silent: true } : {}), ...(o.noted ? { noted: true } : {}),
  },
});
const OUTSIDE: Bi = { vi: "Việc này chỉ làm được qua Zalo.", en: "This can only be done on Zalo." };

/** The speaker and the place, in the words of the small call. */
function speaker(ctx: Ctx, r: Extract<Requester, { kind: "person" }>): { who: string; where: string } {
  const g = ctx.directory.group(r.threadId);
  const of = g?.classId !== undefined ? ` of ${g.classId}` : "";
  const book = ctx.pack.notebook;
  const classes = book.classesOf(r.zaloId);
  const role = book.authority(r) === "management" ? "management" : ctx.directory.rolesOf(r.zaloId).some((x) => x.role === "chuyen_mon") ? "head of teaching" : classes.length > 0 ? `teacher of ${classes.join(", ")}` : "staff";
  const where = r.threadId === ctx.pack.pinned().controlGroupId ? "the operations group" : g === null || g === undefined ? "a private chat with Vinh" : g.kind === "teachers" ? `the teachers' group${of}` : g.kind === "main" ? `the group of the whole class${of}` : of !== "" ? `a group${of}` : "a staff group";
  return { who: `${book.called(r.zaloId, "gv").vi}, ${role}`, where };
}

/** What has a tool of its own is done there: named in the result, it is in front of him for the next step. */
const ELSEWHERE = new Set(["class.request", "key.book", "exam.schedule", "registry.changeStudents", "student.absent", "notebook.remind", "vinh.start", "vinh.pause"]);
const FACET: Partial<Record<Told["kind"], Facet>> = { address: "address", nickname: "nickname", parent: "parent", away: "away", about: "other" };

async function update(actx: ActionCtx, a: { text: string; nonce: string }): Promise<ActionResult> {
  const ctx = ctxOf(actx);
  const book = ctx.pack.notebook;
  const r = actx.requester;
  if (r.kind !== "person") return biMessage(OUTSIDE);
  const now = ctx.clock.now();
  const sort = (matter: string): Promise<Told> => readTold(ctx.ai, { told: matter, message: messageOf(ctx, actx), ...speaker(ctx, r), now, nextLesson: book.nextLesson(book.classFor(r)), kept: book.keptFor(r, a.text) });
  let told: Told;
  try {
    told = await sort(a.text);
  } catch (err) {
    // What he was told is not lost: it waits on the list, each in its own words.
    ctx.log.warn({ err: err instanceof Error ? err.name : "Error" }, "notebook: what he was told could not be read");
    const kept = book.note({ kind: "tool", what: `“${a.text}” (chưa ghi nhớ được: AI lỗi)`, by: r.zaloId, threadId: r.threadId, ref: `memory.unread|${a.text}` });
    return { ...notDone({ vi: "{{Me}} chưa nhớ được điều này ngay, {{me}} ghi lại để xem sau ạ.", en: "I could not take this in just now; I have written it down to look at." }, { why: "phần đọc lời dặn đang lỗi, CHƯA nhớ" }), data: { ok: false, why: "phần đọc lời dặn đang lỗi, CHƯA nhớ, chỉ mới ghi lại", ...(kept ? { noted: true } : {}) } };
  }
  // What a fact is made of may stand a message or two before the one that asks to remember it.
  const talk = ctx.pack.archive.recent(r.threadId, 20, new Date(now.getTime() - 2 * 3_600_000)).map((m) => m.text ?? "").join("\n");
  const words = wordsOf(saidOnly(a.text, told.told, talk), told.missed);
  const said = ctx.pack.classes.named(normalClassId(told.scope));
  const level = LEVELS.find((l) => l === said);
  const classId = level === undefined && levelOf(said) !== undefined ? said : undefined;
  if (classId !== undefined && !ctx.pack.classes.possible(classId)) return unknownClass(ctx, classId);
  if (classId !== undefined) hearClass(ctx, actx, classId);

  const facet = FACET[told.kind];
  // “Nghỉ đến hết tuần sau” is no absence from one lesson, whichever record it was sent to.
  const away = told.kind === "elsewhere" && told.tool === "student.absent" && told.until !== "" && (endOf(told.until, now)?.getTime() ?? 0) > now.getTime() + 2 * 86_400_000;
  if (told.kind === "address") {
    const named = told.who.trim();
    if (named === "") return result(book.remember(r, { facet: "address", value: told.value }));
    const who = pickStaff(await staffCandidates(ctx, classId), named, { vi: "các nhóm nhân viên", en: "the staff groups" });
    return who.ok ? result(book.remember(r, { facet: "address", value: told.value, about: who.id })) : notDone(who.reply, { why: "chưa rõ là đồng nghiệp nào", need: "tên của người đó trên Zalo" });
  }
  if ((facet !== undefined || away) && told.who.trim() !== "" && classesIn(told.who).length === 0) {
    return result(book.remember(r, { facet: facet ?? "away", value: facet === "other" || facet === "parent" ? wordsOf(told.value || a.text, told.missed) : told.value || a.text, student: told.who, classId, ...(told.until !== "" ? { until: told.until } : {}) }));
  }
  switch (told.kind) {
    case "forget":
      return result(book.drop(r, told.ids));
    case "setting": {
      const meant = await settingMeant(ctx.ai, { message: messageOf(ctx, actx) ?? a.text, text: a.text, told }).catch(() => undefined);
      if (meant === undefined) {
        // Nobody could weigh it: then they do.
        const what = ADJUSTABLE[told.setting]?.label;
        return notDone(
          { vi: `{{Me}} chưa đổi gì ạ. {{You}} muốn đổi “${what?.vi ?? `nhắc bài cho ${told.who}`}” thành “${told.value}”, đúng không ạ?`, en: `Nothing is changed yet. Do you want “${what?.en ?? `homework reminders for ${told.who}`}” to become “${told.value}”?` },
          { why: "chưa kiểm được đây có đúng điều họ muốn không nên CHƯA đổi gì", need: "hỏi lại đúng câu này; họ đồng ý thì gọi lại", keep: false },
        );
      }
      return meant ? changeSettings(ctx, r, a, told, words, classId, level, sort) : wished(ctx, actx, r, words, classId);
    }
    case "mistake":
      return result(book.corrected(r, { text: words, classId }));
    case "change":
      return wished(ctx, actx, r, words, classId);
    case "elsewhere":
      // Only the management starts or stops him; from anybody else it is a wish.
      if (told.tool.startsWith("vinh.") && book.authority(r, classId) !== "management") return result(book.wish(r, { text: words, classId }));
      if (told.wrong) {
        // His answer was wrong; the record may be right.
        const noted = book.corrected(r, { text: words, classId });
        const next = ELSEWHERE.has(told.tool) ? `hồ sơ đang ghi khác lời này thì gọi ${told.tool} sửa luôn; ghi đúng rồi thì thôi` : "có việc phải làm lại thì làm luôn bằng công cụ hợp việc";
        return result({ ...noted, facts: { ...noted.facts, next } });
      }
      return notDone(
        { vi: "{{Me}} chưa ghi điều này ạ.", en: "I have not kept this." },
        ELSEWHERE.has(told.tool)
          ? { why: `chưa ghi gì: việc này có công cụ riêng, ${told.tool}`, need: `gọi ngay ${told.tool} để làm việc này`, keep: false }
          : { why: "chưa ghi gì: đây là một việc cần làm, không phải điều để nhớ", need: "làm bằng công cụ hợp việc (open_skill nếu chưa thấy)", keep: false },
      );
    case "nothing":
      return { data: { ok: false, why: "câu này không có điều gì cần nhớ hay đổi", need: "trả lời họ bình thường", keep: false } };
    default: {
      const ends = endInWords(words, now);
      const until = ends.at ?? (told.until === "" ? undefined : endOf(told.until, now));
      if (ends.past) return notDone({ vi: "Ngày cuối trong điều này đã qua rồi ạ. {{You}} nói năm nào ạ?", en: "The last day in this is already past. Which year do you mean?" }, { why: "ngày cuối đã qua nên nhớ cũng không dùng được", need: "ngày cuối đúng" });
      const replaces = told.ids.flatMap((x) => { const n = /^\s*F\s?(\d+)\s*$/iu.exec(x)?.[1]; return n === undefined ? [] : [Number(n)]; });
      // What is told about a student without saying who is kept for colleagues only.
      const kept = book.saveFact(r, { text: words, scope: classId !== undefined ? { classId } : level !== undefined ? { level } : {}, internal: told.internal || told.kind !== "fact", until, replaces });
      // Kept as it is right, and written down that he had it wrong.
      if (told.wrong && kept.ok) book.corrected(r, { text: words, classId });
      return result(kept);
    }
  }
}

/** How he is to work from now on. What he does so already he says; only the rest is a wish, written down for Tri. */
async function wished(ctx: Ctx, actx: ActionCtx, r: Requester, words: string, classId: string | undefined): Promise<ActionResult> {
  const book = ctx.pack.notebook;
  const met = await metBy(ctx.ai, { wish: words, message: messageOf(ctx, actx), does: ctx.duties(r) }).catch(() => undefined);
  if (met === undefined) return result(book.wish(r, { text: words, classId }));
  const more = met.left === "" ? undefined : book.wish(r, { text: `${met.duty.title.vi}: ${met.left}`, classId });
  return {
    data: {
      ok: true, nothingChanged: true, iDoThisByMyself: met.duty.description.vi,
      ...(more === undefined ? {} : { missing: `“${met.left}”: CHƯA có, ${more.noted === true ? "đã ghi cho Trí xem" : "chưa ghi được"}; nói rõ với họ, đừng hứa` }),
      next: "Việc này em tự làm sẵn rồi: nói với họ vậy trong một câu, chỉ đúng phần họ vừa nói tới và lúc nào em làm, không kể các phần khác ghi ở đây. Họ muốn khác chỗ nào thì gọi lại, nói rõ khác gì.",
    },
  };
}

/**
 * A setting is one class's or everybody's: for a level, or for several classes, it is changed one class at a time. What it does not do may be another
 * one's (“đến buổi 22 nhắc cô thu tiền, chỉ nhắn riêng cô”): that part is sorted by itself, once.
 */
async function changeSettings(
  ctx: Ctx, r: Requester, a: { text: string; nonce: string }, told: Told, words: string, classId: string | undefined, level: string | undefined, sort: (matter: string) => Promise<Told>,
): Promise<ActionResult> {
  const named = classId !== undefined ? [classId] : level !== undefined ? ctx.pack.classes.list({ status: "active" }).filter((c) => c.level === level).map((c) => c.id) : classesIn(words);
  if (level !== undefined || named.length > 1) {
    return notDone({ vi: `Cái này {{me}} đổi được cho từng lớp hoặc cho mọi lớp. {{You}} muốn đổi ở những lớp nào ạ${named.length > 0 ? `: ${named.join(", ")}` : ""}?`, en: `I can change this for one class or for every class. Which classes do you mean${named.length > 0 ? `: ${named.join(", ")}` : ""}?` }, { why: "cài đặt này đổi từng lớp một, chưa đổi lớp nào", need: "gọi lại công cụ này một lần cho mỗi lớp họ muốn", facts: { classes: named }, keep: false });
  }
  // Told of a day or of the class, what his sentence left out is in `until` or `scope` already.
  const leftBy = (t: Told): string => (t.left !== "" ? t.left : t.until === "" && !(t.scope !== "" && t.missed.toUpperCase().includes(t.scope.toUpperCase())) ? t.missed : "");
  const left = leftBy(told);
  const also = left === "" ? undefined : await sort(left).catch(() => undefined);
  // Said of another class it is no part of this change: it stays named as not done.
  const same = also?.kind === "setting" && also.setting !== told.setting && ADJUSTABLE[also.setting] !== undefined && (also.scope === "" || normalClassId(also.scope) === named[0]);
  if (also === undefined || !same) return changeSetting(ctx, r, a, told, words, left, named[0]);
  const first = await changeSetting(ctx, r, a, told, words, "", named[0]);
  if ((first.data as { ok?: boolean } | undefined)?.ok === false) return first;
  return together([first, await changeSetting(ctx, r, { nonce: `${a.nonce}:2` }, { ...also, until: also.until === "" ? told.until : also.until }, left, leftBy(also), named[0])]);
}

async function changeSetting(ctx: Ctx, r: Requester, a: { nonce: string }, told: Told, words: string, left: string, classId: string | undefined): Promise<ActionResult> {
  let value = told.value;
  if (r.kind === "person" && ADJUSTABLE[told.setting]?.person === true && ctx.pack.notebook.isManagement(r.zaloId)) {
    if (/^\s*(?:group|nhóm)/iu.test(value.normalize("NFC"))) value = "";
    else {
      const typed = value.trim() || told.who;
      const who = namesSpeaker(typed) ? { ok: true as const, id: r.zaloId, name: typed } : await staffMeant(ctx, r.zaloId, typed);
      if (!who.ok) return notDone(who.reply, { why: "chưa rõ là ai", need: "tên của người đó trên Zalo" });
      if (!ctx.pack.notebook.isManagement(who.id)) return notDone({ vi: `Chuyện học phí {{me}} chỉ nhắn cho ban quản lý ạ, mà “${who.name}” thì không phải.`, en: `I only write to the management about fees, and “${who.name}” is not one of them.` }, { why: "người này không thuộc ban quản lý", need: "một người của ban quản lý" });
      value = who.id;
    }
  }
  return result(await ctx.pack.notebook.adjust(r, { text: words, setting: told.setting, value, left, classId, student: told.who, until: told.until, nonce: a.nonce }));
}

const updateAction = staffTool(defineAction({
  id: "memory.update",
  feature: FEATURE_ID,
  description: {
    vi: "Nhớ, sửa hoặc bỏ một điều nhân viên dặn {{me}}: thông tin của trung tâm hay của lớp; cách gọi, chuyện của một người; muốn {{me}} làm khác đi (giờ nhắc, cách viết, có làm hay không); chê {{me}} làm sai. Lịch học, ngày nghỉ thì class.request. text: lời họ dặn thành một câu đọc riêng vẫn hiểu (lớp nào, ai, đến ngày nào, đủ mọi điều kiện), không thêm điều họ không nói; mỗi điều một lần gọi. Kết quả cho biết đã nhớ, đã đổi, hay mới ghi lại cho Trí duyệt: nói đúng như vậy.",
    en: "Remembers, changes or drops something a colleague tells me: what is so at the centre or in a class; how to call somebody, or something about a person; that they want me to work differently; that I did something wrong. Days off and hours: class.request. text: what they said as one sentence that can be read on its own, with nothing they did not say; one call for each matter. The result says whether it is kept, changed or only written down for Tri: say just that.",
  },
  examples: [
    { vi: "nhớ giúp chị học phí đợt này đóng trước 10/1 nhé", en: "remember that this course's fees are due before 10/1" },
    { vi: "từ giờ lớp B1.9 nhắc bài lúc 20h thôi", en: "from now on remind B1.9 at 8 pm" },
    { vi: "bỏ cái dặn hôm qua đi", en: "drop what I told you yesterday" },
  ],
  reach: "class",
  args: z.object({ text: z.string().min(1).max(1000), nonce }),
  permission: STAFF,
  // Told something, he keeps it at once and says what became of it; dropping it is one line.
  noConfirm: true,
  bookkeeping: true,
  idempotencyKey: (a) => a.nonce,
  describeVi: (a) => `ghi nhớ: ${a.text}`,
  describeEn: (a) => `remember: ${a.text}`,
  run: update,
}));

/**
 * The same for a parent or student in their own group (a family tool is offered to families only, a staff tool to staff only). What they may tell him is
 * four things, so the tool asks for them by name and nothing has to be sorted.
 */
const familySaveAction = defineAction({
  id: "memory.familySave",
  feature: FEATURE_ID,
  description: {
    vi: "Nhớ điều phụ huynh, học viên nói rõ về mình. address: muốn được gọi thế nào, như “chị Hoa”; parent: là gì của bạn, như “mẹ”; nickname: tên ở nhà của bạn. remark: góp ý về cách {{me}} nhắn tin, ghi cho trung tâm xem, không tự đổi cách làm; khiếu nại về lớp, giáo viên, học phí không thuộc đây.",
    en: "Remembers what a parent or student clearly says about themselves. address: how to call them, such as “chị Hoa”; parent: who they are to the student, such as “mẹ”; nickname: the student's name at home. remark: what they say about how I write, for the centre to read; it changes nothing by itself; complaints about a class, a teacher or fees do not belong here.",
  },
  family: "notice",
  reach: "thread",
  args: z.object({ address: z.string().max(60).optional(), parent: z.string().max(60).optional(), nickname: z.string().max(60).optional(), remark: z.string().max(600).optional(), nonce }),
  permission: ["everyone"],
  noConfirm: true,
  idempotencyKey: (a) => a.nonce,
  run(actx, a) {
    const r = actx.requester;
    if (r.kind !== "person") return done(biMessage(OUTSIDE));
    const book = ctxOf(actx).pack.notebook;
    const kept = (["address", "parent", "nickname"] as const).flatMap((facet) => {
      const value = a[facet]?.trim() ?? "";
      return value === "" ? [] : [book.remember(r, { facet, value })];
    });
    const remark = a.remark?.trim() ?? "";
    if (remark !== "") {
      const ok = book.note({ kind: "idea", what: remark, by: r.zaloId, threadId: r.threadId }) !== undefined;
      kept.push({ ok, noted: true, reply: { vi: "{{Me}} ghi nhận ạ, cảm ơn {{you}}.", en: "I have noted it, thank you." }, facts: { state: "đã ghi lại cho trung tâm xem, CHƯA đổi gì" } });
    }
    // One that could not be kept is what he has to speak of.
    const o = kept.find((x) => !x.ok) ?? kept.at(-1);
    return done(o ? result(o) : { data: { ok: false, why: "không có điều gì để nhớ", need: "trả lời họ bình thường", keep: false } });
  },
});

const LIST_LINES = 15;
const LIST_CHARS = 3000;

const listAction = staffTool(defineAction({
  id: "memory.list",
  feature: FEATURE_ID,
  description: {
    vi: "Xem những điều {{me}} đang nhớ mà người hỏi được xem: thông tin của trung tâm và các lớp, chuyện về người, cách làm việc đã đổi, lời dặn còn chờ Trí duyệt. Xem trước khi nói là chưa ai dặn. Việc {{me}} tự làm không nằm ở đây: control.help. Chỉ xem. about: điều cần tìm, bằng vài chữ (tên lớp, chuyện gì); bỏ trống là tất cả.",
    en: "Reads what I remember that this person may see: what is so at the centre and in the classes, about people, how I was told to work, and wishes still waiting for Tri. Look here before saying nobody told me. What I do by myself is not in here: control.help. Read-only. about: what to look for in a few words (a class, a matter); empty for everything.",
  },
  examples: [
    { vi: "Vinh đang nhớ những gì?", en: "what do you remember?" },
    { vi: "ban quản lý có dặn gì về nghỉ Tết không?", en: "did the management say anything about the Tết holiday?" },
  ],
  readOnly: true,
  noConfirm: true,
  reach: "read",
  args: z.object({ about: z.string().max(200).optional(), nonce }),
  permission: STAFF,
  idempotencyKey: (a) => a.nonce,
  run(actx, a) {
    const ctx = ctxOf(actx);
    const book = ctx.pack.notebook;
    const r = actx.requester;
    const me = r.kind === "person" ? r.zaloId : "";
    // In a group that is not the management's, only what is about its class or the person asking is read out; to a family's ears nothing internal.
    const group = r.kind === "person" ? ctx.directory.group(r.threadId) : null;
    const pin = ctx.pack.pinned();
    const only = group && r.kind === "person" && ![pin.controlGroupId, pin.testGroupId].includes(r.threadId) ? (group.classId ?? "") : undefined;
    const aloud = r.kind === "person" && book.isFamilyThread(r.threadId);
    const facts = book.factsHere(r);
    const memories = book.memories().filter((m) => book.concerns(r, m) && (only === undefined || m.classId === only || m.personId === me) && (!aloud || m.familyOk));
    const words = contentWords(a.about ?? "");
    const near = (t: string): number => contentWords(t).filter((w) => words.includes(w)).length;
    const all = [
      ...facts.map((n) => ({ at: n.createdAt, text: factLine(n), wish: false })),
      ...memories.map((m) => ({ at: m.at, text: `${book.line(m)} (dặn ${dayMonth(m.at)})`, wish: false })),
      ...(only === undefined ? book.wishes(r).filter((n) => n.by === me).map((n) => ({ at: n.createdAt, text: `${n.what} (dặn ${dayMonth(n.createdAt)})`, wish: true })) : []),
    ].map((x) => ({ ...x, near: near(x.text) })).sort((x, y) => y.near - x.near || y.at.getTime() - x.at.getTime());
    if (all.length === 0) return done({ ...biMessage({ vi: "Chưa ai dặn {{me}} điều nào để nhớ ạ.", en: "Nobody has asked me to remember anything yet." }), data: { remembered: [] } });
    let used = 0;
    const shown = all.slice(0, LIST_LINES).filter((x) => (used += x.text.length) <= LIST_CHARS);
    const more = all.length - shown.length;
    // A wish nobody approved yet is not what he goes by, and every line of it says so: retold from under a heading, it became something he remembers.
    const lines = (wish: string): string[] => shown.map((x) => `- ${x.wish ? `${wish} ` : ""}${x.text}`);
    return done({
      ...biMessage({
        vi: ["{{Me}} đang nhớ:", ...lines("(chờ Trí duyệt, {{me}} CHƯA làm theo)"), ...(more > 0 ? [`… và ${more} điều nữa ở trang Sổ tay.`] : [])].join("\n"),
        en: ["I remember:", ...lines("(waits for Tri, NOT followed yet)"), ...(more > 0 ? [`… and ${more} more on the Notebook page.`] : [])].join("\n"),
      }),
      // Somebody's link to an outside test stood here, and he told a colleague that he sends it to the parents.
      data: {
        ...(words.length > 0 && all[0]?.near === 0 ? { note: `không điều nào có chữ “${a.about ?? ""}”; đọc các dòng trên xem có điều nào cùng ý không, không có thì là chưa ai dặn` } : {}),
        whatThisIs: "điều người ta dặn hay kể, KHÔNG phải việc em tự làm. Họ hỏi em làm gì, nhắc gì thì xem control.help rồi mới trả lời.",
      },
    });
  },
}));

// --- an answer kept for the class (offered after it was passed on to a family) ------------------------------------------------------

const keepAction = defineAction({
  id: KEEP_ACTION,
  feature: FEATURE_ID,
  args: z.object({
    classId: zClassId,
    question: z.string().min(1).max(500),
    answer: z.string().min(1).max(1500),
    /** The handed-off case the answer came from (#H3): one offer per case. */
    code: z.string().min(1).max(20),
    /** How long it is used (`notebook.keepDays` of the class, read by the one who offers). */
    days: z.number().int().min(1).max(365),
    by: z.string().min(1),
    nonce,
  }),
  permission: ["role:bql", "role:admin", "role:chuyen_mon", "role:gv(own-class)", "role:ta(own-class)"],
  scope: (a) => a.classId,
  internal: true,
  reach: "class",
  // One offer per case, whatever happens after it.
  idempotencyKey: (a) => `${a.classId}:${a.code}`,
  // The offer: only the person who answered is asked, and nothing is stored before their "ok".
  requiresApproval: (a) => ({ zaloIds: [a.by] }),
  describeVi: (a) =>
    `{{Me}} lưu câu này để lần sau tự trả lời gia đình lớp ${a.classId} nhé?\n“${a.question}” → “${a.answer}”\n(Dùng ${String(a.days)} ngày, chỉ cho lớp ${a.classId}. Đồng ý thì trả lời “ok”, không thì “không”.)`,
  describeEn: (a) =>
    `Shall I keep this to answer families of ${a.classId} myself next time?\n“${a.question}” → “${a.answer}”\n(Used for ${String(a.days)} days, for ${a.classId} only. Reply “ok” to keep it, “no” otherwise.)`,
  run(actx, a): Promise<ActionResult> {
    const ctx = ctxOf(actx);
    const text = `${a.question.trim()} → ${a.answer.trim()}`;
    if (actx.mode === "shadow") return done(biMessage({ vi: `(Chế độ thử: {{me}} chưa lưu.) “${text}”`, en: `(Trial mode: nothing was kept.) “${text}”` }));
    const n = ctx.pack.notes.add({ text, scope: { classId: a.classId }, audience: "family", expiresAt: endAfterDays(ctx.clock.now(), a.days), by: a.by });
    const [heard, until] = [audienceText(n.audience, n.audience === "staff"), untilText(n.expiresAt)];
    return done(biMessage({ vi: `Vâng, {{me}} nhớ rồi: “${n.text}”. Dùng cho lớp ${a.classId}, ${heard.vi}; ${until.vi}.`, en: `Noted: “${n.text}”. For class ${a.classId}, ${heard.en}; ${until.en}.` }));
  },
});

export const memoryActions: AnyActionDef[] = [updateAction, familySaveAction, listAction, keepAction];
