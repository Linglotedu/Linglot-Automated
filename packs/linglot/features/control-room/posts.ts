import { z } from "zod";
import { biMessage, defineAction, type ActionCtx, type ActionResult } from "@linglot/core";
import { POST_ACTION } from "../../src/operations.js";
import { FEATURE_ID, type Ctx } from "./engine.js";

const zBi = z.object({ vi: z.string(), en: z.string() });

const postArgs = z.object({
  /** The key of the post: one question, and one message sent. */
  key: z.string().min(1),
  /** The feature that wanted to post. */
  feature: z.string().min(1),
  intro: zBi,
  threadId: z.string().min(1),
  /** Exactly what goes out. */
  text: z.string().max(4000),
  images: z.array(z.string()).default([]),
  files: z.array(z.string()).default([]),
  mentionIds: z.array(z.string()).default([]),
  deadline: z.iso.datetime().optional(),
  /** How many times the draft was changed ("sửa: …"): each version is approved by itself. */
  revision: z.number().int().min(0),
});
type PostArgs = z.infer<typeof postArgs>;

const unquote = (s: string): string => s.trim().replace(/^["“”'‘’]+|["“”'‘’]+$/gu, "").trim();

/**
 * The draft after "sửa: …". "đổi X thành Y" (or "X -> Y") and "bỏ X" change those words when they are in the draft; anything
 * else is the new text itself. Either way the new draft is shown and approved again, so a misreading never goes out.
 */
export function editedText(text: string, edit: string): string {
  const e = edit.normalize("NFC").trim();
  const swap = /^(?:đổi|thay|sửa)?\s*(.+?)\s+(?:thành|bằng|->|→|=>)\s+(.+)$/isu.exec(e);
  if (swap) {
    const from = unquote(swap[1] as string);
    if (from !== "" && text.includes(from)) return text.replace(from, unquote(swap[2] as string));
  }
  const drop = /^(?:bỏ|xóa|xoá)\s+(?:câu|chữ|đoạn|phần)?\s*(.+)$/isu.exec(e);
  if (drop) {
    const words = unquote(drop[1] as string);
    if (words !== "" && text.includes(words)) return text.replace(words, "").replace(/ {2,}/gu, " ").trim();
  }
  return unquote(e);
}

/**
 * A post to a class's main group, or anything else a feature puts to the management: held until cô Hà or cô Hiền approves
 * the very text, then sent once. Opened by the pack's `askOperations`, never asked for by a person.
 */
export const postAction = defineAction({
  id: POST_ACTION,
  feature: FEATURE_ID,
  args: postArgs,
  permission: ["scheduler"],
  internal: true,
  reach: "multi",
  idempotencyKey: (a: PostArgs) => `${a.key}:${a.revision}`,
  requiresApproval: { role: "bql" },
  describeVi: (a: PostArgs, view) =>
    `${a.intro.vi}\nNhóm nhận: ${view.directory.group(a.threadId)?.name ?? a.threadId}${a.images.length + a.files.length > 0 ? `\nKèm ${a.images.length + a.files.length} ảnh/tệp` : ""}\nNguyên văn:\n${a.text}`,
  describeEn: (a: PostArgs, view) =>
    `${a.intro.en}\nTo the group: ${view.directory.group(a.threadId)?.name ?? a.threadId}${a.images.length + a.files.length > 0 ? `\nWith ${a.images.length + a.files.length} picture(s) or file(s)` : ""}\nWord for word:\n${a.text}`,
  revise: (a: PostArgs, edit: string): PostArgs => ({ ...a, text: editedText(a.text, edit), revision: a.revision + 1 }),
  run(actx: ActionCtx, a: PostArgs): Promise<ActionResult> {
    const ctx = actx.feature as Ctx;
    const where = ctx.directory.group(a.threadId)?.name ?? a.threadId;
    if (a.deadline !== undefined && new Date(a.deadline).getTime() <= ctx.clock.now().getTime()) {
      return Promise.resolve(biMessage({ vi: `Tin cho nhóm ${where} đã quá giờ nên {{me}} không gửi nữa ạ.`, en: `The message for ${where} is past its time, so I did not send it.` }));
    }
    if (ctx.pack.modeOf(a.feature) === "off") {
      return Promise.resolve(biMessage({ vi: `Tính năng gửi tin này đang tắt nên {{me}} chưa gửi vào nhóm ${where} ạ.`, en: `The feature behind this message is switched off, so I did not send it to ${where}.` }));
    }
    const sent = actx.send(
      {
        threadId: a.threadId, threadKind: "group", text: a.text,
        ...(a.images.length > 0 ? { images: a.images } : {}), ...(a.files.length > 0 ? { files: a.files } : {}), ...(a.mentionIds.length > 0 ? { mentionIds: a.mentionIds } : {}),
      },
      { idempotencyKey: a.key, ...(a.deadline !== undefined ? { deadline: new Date(a.deadline) } : {}) },
    );
    if (sent.dropped) return Promise.resolve(biMessage({ vi: `{{Me}} chưa gửi được vào nhóm ${where} ạ.`, en: `I could not send it to ${where}.` }));
    return Promise.resolve(biMessage({ vi: `Dạ {{me}} gửi vào nhóm ${where} rồi ạ.`, en: `Sent to ${where}.` }));
  },
});
