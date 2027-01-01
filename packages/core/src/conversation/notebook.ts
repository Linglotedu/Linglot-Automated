/**
 * What Vinh keeps between conversations, as a turn reads it. The store is somebody else's (a pack gives it as
 * `PackDef.conversation.notebook`); without one the blocks are empty and nothing else changes. Each entry is one line in
 * plain Vietnamese. Only turns with staff and the management read the first two: they may hold things said among colleagues.
 * It gives the few entries that matter to this message; what is left out is looked up with a tool.
 */
export type NotebookPort = {
  /** Questions he asked this person in this thread and still waits on; what they write next counts as said to him. */
  openQuestionsFor(threadId: string, personId: string): string[];
  /**
   * What people told him that matters here: about this person, this class, the centre, and about what `text` speaks of. `since`: how far back the chat
   * goes that he reads with it; what is said there and has been dropped or decided meanwhile is named, or he goes on using it from there.
   */
  standingNotesFor(who: { classId?: string; personId?: string; threadId: string; text?: string; since?: Date }): string[];
  /** What the management taught him about writing to families (all classes, or this one), with nobody's name in it. Read by turns with a family. */
  familyRulesFor?(classId: string | undefined): string[];
  /** What this family told him about themselves in this group: how to call them, the child's name at home. Read by turns with that family. */
  familyNotesFor?(who: { threadId: string; personId: string }): string[];
  /** He told a colleague that he wrote down what they said: this makes it so. */
  noteDown?(o: { text: string; personId: string; threadId: string; classId?: string }): void;
};

export const NO_NOTEBOOK: NotebookPort = { openQuestionsFor: () => [], standingNotesFor: () => [] };
