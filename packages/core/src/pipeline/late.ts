import { currentCorrelationId, newCorrelationId } from "../log/correlation.js";

/**
 * A message read back long after it was written is recorded, not answered: the correlation id of its handling says so, also in
 * work an observer goes on with later, and the outbox takes nothing for the thread it came from.
 */
export const lateCorrelation = (threadId: string): string => `late:${threadId}:${newCorrelationId()}`;

export const answersLateMessage = (threadId: string): boolean => currentCorrelationId()?.startsWith(`late:${threadId}:`) === true;
