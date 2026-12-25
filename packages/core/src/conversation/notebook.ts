/**
 * What Vinh keeps between conversations, as a turn reads it. The store is somebody else's (a pack gives it as
 * `PackDef.conversation.notebook`); without one both blocks are empty and nothing else changes. Each entry is one line in
 * plain Vietnamese. Only turns with staff and the management read the first two: they may hold things said among colleagues.
 */
export type NotebookPort = {
  /** Questions he asked this person in this thread and still waits on; what they write next counts as said to him. */
  openQuestionsFor(threadId: string, personId: string): string[];
  /** What people told him to keep in mind about this person, this class or this thread, and about what `text` names. */
  standingNotesFor(who: { classId?: string; personId?: string; threadId: string; text?: string }): string[];
  /** What the management taught him about writing to families (all classes, or this one), with nobody's name in it. Read by turns with a family. */
  familyRulesFor?(classId: string | undefined): string[];
  /** He told a colleague that he wrote down what they said: this makes it so. */
  noteDown?(o: { text: string; personId: string; threadId: string; classId?: string }): void;
};

export const NO_NOTEBOOK: NotebookPort = { openQuestionsFor: () => [], standingNotesFor: () => [] };
