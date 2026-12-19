import type { RuleIntent } from "@linglot/core";

/**
 * No typed command yet. The sheet fill runs only from the morning check and only on the GV's "ok" to its approval
 * (approval words are the core's, M25); `watch.fillSheet` is internal so no typed text can reach it.
 */
export const teacherWatchIntents: RuleIntent[] = [];
