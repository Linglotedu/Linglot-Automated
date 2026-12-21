import { NEW_MESSAGE, TOOL_RESULT, type AiInput } from "@linglot/core";

/**
 * Scripting the conversation step (core conversation/turn.ts) with the fake AI: which message a call answers, what its
 * tools returned, and the usual answers (call a tool and say what it returned, just say something, stay silent).
 */

const folded = (s: string): string => s.normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/gu, "d").replace(/Đ/gu, "D").toLowerCase();

/** True for a call of the conversation step. */
export const isTurn = (i: AiInput): boolean => (i.text ?? "").includes(`\n\n${NEW_MESSAGE}:\n`);

/** The message a turn answers, as typed (with the note of what it carries). */
export function messageOf(i: AiInput): string {
  const after = (i.text ?? "").split(`\n\n${NEW_MESSAGE}:\n`)[1] ?? "";
  return (after.split(new RegExp(`\\n\\n(?:${TOOL_RESULT} |LƯU Ý: |\\((?:Kèm|Có) \\d)`, "u"))[0] ?? "").trim();
}

/** What the tools of this turn answered so far. */
export function resultsOf(i: AiInput): { action: string; status: string; text: string }[] {
  return [...(i.text ?? "").matchAll(new RegExp(`${TOOL_RESULT} (\\S+) \\(([^)]*)\\):\\n«([\\s\\S]*?)»`, "gu"))].map((m) => ({ action: m[1]!, status: m[2]!, text: m[3]! }));
}

/** Matches the turn whose message fits `re`, compared without accents and in lower case. */
export const hears = (re: RegExp) => (i: AiInput): boolean => isTurn(i) && re.test(folded(messageOf(i)));

/** Asks for the tool, then says what it returned (or `say`). A command that changes something stops at its read-back. */
export const calls = (action: string, args: Record<string, unknown> = {}, say?: string) => (i: AiInput): unknown => {
  const done = resultsOf(i).filter((r) => r.action === action);
  if (done.length === 0) return { tools: [{ action, args }] };
  const last = done.at(-1)!;
  return { reply: say ?? (last.status === "done" && last.text !== "" ? last.text : "Việc này em chưa làm được ạ.") };
};

export const says = (reply: string): unknown => ({ reply });
export const silent = { silent: true };
