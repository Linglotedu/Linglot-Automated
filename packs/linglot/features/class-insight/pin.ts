import { z } from "zod";
import { biText, defineAction, REFUSAL_TEXT, type ActionResult, type Observer, type SentRef } from "@linglot/core";
import { needCtx } from "../../src/common.js";
import { notDone } from "../../src/coping.js";
import { nonce, READERS } from "./connectors.js";
import { FEATURE_ID, type Ctx } from "./engine.js";

const KEY = `${FEATURE_ID}:pin:`;

/** "Ghim giúp anh: mai 19h họp nhé": the words go to the top of the group they were said in, with no question back, and only among colleagues: where families read he pins nothing but their links. */
export const zaloPin = defineAction({
  feature: FEATURE_ID,
  id: "zalo.pin",
  description: {
    vi: "Ghim một lời lên đầu nhóm đang nói khi nhân viên nhờ ghim; chỉ ở nhóm giáo viên, nhóm vận hành, nhóm thử, nơi khác thì nói thật là không ghim được. text: đúng lời họ đưa, không thêm bớt. Link bài tập cho các nhà: homework.sendLinks.",
    en: "Pins words to the top of the group we are talking in when a colleague asks for it; only in a teacher group, the operations group and the test group, anywhere else I say that I cannot. text: exactly the words they gave. The homework links of the families: homework.sendLinks.",
  },
  examples: [{ vi: "ghim giúp anh: mai 19h họp toàn trung tâm nhé", en: "pin this for me: we all meet at 19:00 tomorrow" }, { vi: "em ghim lên đầu nhóm: thứ 6 thi giữa kỳ, 19h có mặt", en: "pin to the top of the group: midterm on Friday, be there at 19:00" }],
  args: z.object({ text: z.string().min(1).max(1000), nonce }),
  reach: "thread",
  permission: [...READERS],
  noConfirm: true,
  bookkeeping: true,
  idempotencyKey: (a) => a.nonce,
  describeVi: (a) => `Ghim trong nhóm này: ${a.text}`,
  describeEn: (a) => `Pin in this group: ${a.text}`,
  run(actx, a): Promise<ActionResult> {
    const ctx = needCtx(actx);
    const threadId = actx.requester.kind === "person" ? actx.requester.threadId : "";
    const { controlGroupId, testGroupId } = ctx.pack.pinned();
    if (threadId !== controlGroupId && threadId !== testGroupId && ctx.directory.group(threadId)?.kind !== "teachers") {
      return Promise.resolve(notDone({ vi: "{{Me}} chỉ ghim được ở nhóm giáo viên và nhóm vận hành thôi ạ. Ở đây {{you}} ghim giúp {{me}} nhé.", en: "I can only pin in a teacher group and the operations group. Please pin it here yourself." }, { why: "chỉ ghim được ở nhóm giáo viên, nhóm vận hành và nhóm thử", keep: false }));
    }
    const sent = ctx.send({ threadId, threadKind: "group", text: a.text, pin: {} }, { idempotencyKey: `${KEY}${a.nonce}`, asked: true });
    if (sent.dropped) return Promise.resolve(notDone({ vi: "{{Me}} chưa ghim được ở nhóm này ạ.", en: "I could not pin it in this group." }, { why: sent.refused === undefined ? "tính năng đang tắt" : REFUSAL_TEXT[sent.refused].vi, keep: false }));
    return Promise.resolve({ quiet: true, data: { ok: true, state: "đang ghim, vài giây nữa hiện ở đầu nhóm này; nhóm không cho ghim thì em tự nhắn là vậy" } });
  },
});

/** The group did not let him: the words went as a message, and he says why they are not at the top. */
export const pinObservers: Observer[] = [
  {
    id: "not-pinned",
    on: "send.done",
    filter: (e: { sentRef: SentRef }) => e.sentRef.pinned === false,
    handle(c, e: { outboxId: string }) {
      const ctx = c as Ctx;
      const row = ctx.db.prepare("SELECT thread_id AS thread, idempotency_key AS key FROM outbox WHERE id = ?").get(e.outboxId) as { thread: string; key: string } | undefined;
      if (row?.key.startsWith(KEY) === true) {
        const text = {
          vi: "Nhóm này không cho {{me}} ghim nên {{me}} gửi thành tin ạ. Trưởng nhóm bật cho thành viên ghim, hoặc cho Linglot làm phó nhóm thì {{me}} ghim được.",
          en: "This group does not let me pin, so it went as a message. I can pin once its head lets members pin, or makes Linglot a deputy.",
        };
        ctx.send({ threadId: row.thread, threadKind: "group", ...biText(text) }, { idempotencyKey: `${row.key}:not-pinned`, asked: true });
      }
      return Promise.resolve();
    },
  },
];
