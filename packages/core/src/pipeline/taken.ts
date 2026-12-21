import { currentCorrelationId } from "../log/correlation.js";

/**
 * One message gets one answer. A feature whose observer takes a message to answer it later (a result list it reads on the
 * next tick, a book of answers) says so with `takeMessage()`; one that answers at once needs not, its message in the outbox
 * shows it. The conversation then stays out, or, when Vinh was called by name, only adds what is still unanswered.
 */
const taken = new Set<string>();

/** Called inside an observer of `message.received`: this feature answers the message itself. */
export function takeMessage(): void {
  const id = currentCorrelationId();
  if (id !== undefined) taken.add(id);
}

/** Did a feature take the message now being processed? Asked once per message. */
export function wasTaken(): boolean {
  const id = currentCorrelationId();
  return id !== undefined && taken.delete(id);
}
