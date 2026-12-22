import { isTurn, messageOf, calls, type TestBot } from "@linglot/testkit/test-bot";

/** Says `text` the way a person types it; the scripted AI picks `action` with `args` for it, as the real one would. */
export async function ask(t: TestBot, thread: string, who: string, text: string, action: string, args: Record<string, unknown> = {}, say?: string): Promise<void> {
  t.ai.reply((i) => isTurn(i) && messageOf(i).includes(text), calls(action, args, say));
  await t.say(thread, who, text);
}

/** Same, for a command that changes something: it stops at its read-back and goes on after a yes. */
export async function askAndConfirm(t: TestBot, thread: string, who: string, text: string, action: string, args: Record<string, unknown> = {}, say?: string): Promise<void> {
  await ask(t, thread, who, text, action, args, say);
  await t.flush();
  await t.say(thread, who, "ok");
  await t.flush();
}
