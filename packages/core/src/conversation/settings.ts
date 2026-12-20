import { z } from "zod";
import type { SettingsRegistry } from "../settings/settings.js";

/** Setting scope `conversation`: the one safety cap on replies per thread (two bots, or two people bantering, cannot loop him). */
export const CONVERSATION_SCOPE = "conversation";

export const conversationSettingsSchema = z.object({
  /** Most answers an hour in one staff, control or test group or direct message. When it is reached he says so, once. */
  staffPerHour: z.number().int().min(5).max(500),
  /** Most answers an hour in one family thread. */
  familyPerHour: z.number().int().min(1).max(200),
  /** Most answers an hour to someone with no role who writes by direct message. */
  outsiderPerHour: z.number().int().min(0).max(60),
});
export type ConversationSettings = z.infer<typeof conversationSettingsSchema>;
export const CONVERSATION_DEFAULTS: ConversationSettings = { staffPerHour: 60, familyPerHour: 30, outsiderPerHour: 5 };

export function registerConversationSettings(registry: SettingsRegistry): void {
  registry.register(CONVERSATION_SCOPE, conversationSettingsSchema, CONVERSATION_DEFAULTS, {
    fields: {
      staffPerHour: { labelVi: "Số câu Vinh trả lời nhiều nhất trong một giờ ở một nhóm nhân viên hoặc tin riêng (chạm mức thì Vinh nói rõ)", labelEn: "Most answers per hour in one staff chat or direct message (Vinh says so when it is reached)", edit: "page" },
      familyPerHour: { labelVi: "Số câu Vinh trả lời nhiều nhất trong một giờ ở một nhóm phụ huynh, học viên", labelEn: "Most answers per hour in one family group", edit: "page" },
      outsiderPerHour: { labelVi: "Số câu Vinh trả lời nhiều nhất trong một giờ cho một người lạ nhắn riêng (0: không trả lời)", labelEn: "Most answers per hour to a stranger's direct messages (0: no answer)", edit: "page" },
    },
  });
}

/** The settings in force, or the defaults where the scope is not registered (a bare test setup). */
export function conversationSettingsOf(settings: Pick<SettingsRegistry, "effective">): ConversationSettings {
  try {
    return settings.effective<ConversationSettings>(CONVERSATION_SCOPE);
  } catch {
    return CONVERSATION_DEFAULTS;
  }
}

const HOUR_MS = 3_600_000;

/** Counts the answers of the last hour per thread, in memory. */
export class HourlyCap {
  private readonly times = new Map<string, number[]>();
  private readonly told = new Map<string, number>();

  private recent(threadId: string, now: number): number[] {
    const list = (this.times.get(threadId) ?? []).filter((t) => now - t < HOUR_MS);
    this.times.set(threadId, list);
    return list;
  }

  note(threadId: string, now: Date): void {
    this.recent(threadId, now.getTime()).push(now.getTime());
  }

  /** When the thread may be answered again, or undefined when it may be answered now. */
  fullUntil(threadId: string, now: Date, max: number): Date | undefined {
    const list = this.recent(threadId, now.getTime());
    return list.length < max ? undefined : new Date(list[list.length - max]! + HOUR_MS);
  }

  /** True the first time it is asked for this full hour: the line "I stop for a while" is said once. */
  tellOnce(threadId: string, now: Date): boolean {
    const at = this.told.get(threadId);
    if (at !== undefined && now.getTime() - at < HOUR_MS) return false;
    this.told.set(threadId, now.getTime());
    return true;
  }
}
