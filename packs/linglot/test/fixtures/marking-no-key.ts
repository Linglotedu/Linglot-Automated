import { expect } from "vitest";
import { ChannelSendError, type AiInput } from "@linglot/core";
import { CLASS, GV, markingBot, sentTo, textsTo, WEEK, type Marking } from "./marking-bot.js";
import { samplePdf } from "../../src/media/pages.js";

/* What the tests of marking without the teachers' key share: a class with no key, and a piece shown in a chat. */

export const isSolve = (i: AiInput): boolean => (i.system ?? "").includes("solve the exercises on");
/** The closer look at answers about to be marked wrong; here it finds each of them wrong indeed. */
export const isCheck = (i: AiInput): boolean => (i.system ?? "").includes("answers about to be marked wrong");
export const stillWrong = (i: AiInput): unknown => ({ items: [...(i.system ?? "").matchAll(/item (\S+): đọc được \/ read “([^”]*)”; tưởng đúng là \/ thought right “([^”]*)”/gu)].map((m) => ({ item: m[1], student: m[2], right: m[3], verdict: "wrong" })) });
export const isPick = (i: AiInput): boolean => (i.system ?? "").includes("Which piece does the colleague want");
export const isHereRead = (i: AiInput): boolean => (i.system ?? "").includes("homework a colleague sent");
export const countOf = (m: Marking, match: (i: AiInput) => boolean): number => m.t.ai.calls.filter((c) => match(c.input)).length;
export const latest = (m: Marking) => m.ctx.pack.gradings.ofStudent(CLASS, m.minh)[0];
export const pictures = (m: Marking, thread: string) => sentTo(m.t, thread).filter((x) => (x.images?.length ?? 0) > 0);
export const scores = (m: Marking) => m.ctx.pack.scores.forWeek(CLASS, WEEK);
/** Until the function it returns is called nothing gets into these groups: Zalo cuts every send off (`maybeSent`: after it had begun to post). */
export function cutOff(m: Marking, groups: readonly string[], maybeSent: boolean): () => void {
  const send = m.t.channel.send.bind(m.t.channel);
  m.t.channel.send = (x) => (groups.includes(x.threadId) ? Promise.reject(new ChannelSendError("the line broke", maybeSent)) : send(x));
  return () => {
    m.t.channel.send = send;
  };
}
/** The Zalo id of the picture he posted when the homework was marked. */
export const lastPictureOf = (m: Marking): string =>
  (m.t.bot.services.db.prepare("SELECT o.sent_msg_id AS id FROM outbox o JOIN f_grading_page_msgs p ON p.send_key = o.idempotency_key").get() as { id: string }).id;

/** Page 24 solved: all sure but for what `over` changes. */
export const solved24 = (over: Record<string, object> = {}): unknown => ({
  pages: [{ image: 1, page: 24, exercises: ["a", "b"].map((x, e) => ({ exercise: String(e + 1), items: [1, 2, 3, 4, 5].map((i) => ({ item: String(i), answers: [`${x}${i}`], sure: true, ...over[`${e + 1}/${i}`] })) })) }],
});
export const STAFF_GROUP = "test";
export const box = { x: 0.1, y: 0.1, w: 0.2, h: 0.04 };
/** A text on the first page, five questions on the second; `answers` as the student wrote them. */
export const read = (answers: string[]): unknown => ({
  pages: [{ image: 1, exercises: [] }, { image: 2, exercises: [{ exercise: "1", items: answers.map((answer, i) => ({ item: String(i + 1), answer, confidence: 0.95, box: { ...box, y: 0.1 * (i + 1) } })) }] }],
});
export const solved = { pages: [{ image: 1, exercises: [] }, { image: 2, exercises: [{ exercise: "1", items: ["B", "went", "True", "saw", "?"].map((a, i) => ({ item: String(i + 1), answers: [a], sure: i !== 4 })) }] }] };
export const pdf = async (m: Marking, thread: string, who: string, text = "", more = {}): Promise<void> => {
  m.t.channel.addMedia("bai-doc", samplePdf(2), "application/pdf");
  await m.t.say(thread, who, text, { attachments: [{ kind: "file", name: "bai-doc.pdf", refId: "bai-doc" }], ...more });
};

export async function shownBot(answers: string[], mode: "shadow" | "auto" = "shadow", more: Record<string, "auto"> = {}): Promise<Marking> {
  const m = await markingBot({ mode, noKey: true, modes: { "control-room": "auto", ...more } });
  m.t.ai.reply(isCheck, stillWrong).reply(isSolve, solved).reply(isHereRead, read(answers));
  return m;
}

/** Told to send work to a family, he asks first; whoever wanted it says yes there. The question. */
export async function agree(m: Marking, thread: string): Promise<string> {
  const asked = textsTo(m.t, thread).at(-1) ?? "";
  expect(asked).toMatch(/^Em gửi .* vào nhóm riêng “.*” nhé\?$/su);
  await m.t.say(thread, GV, "đồng ý", thread === GV ? { threadKind: "user" } : {});
  await m.t.flush();
  return asked;
}
