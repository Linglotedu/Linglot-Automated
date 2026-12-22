import { foldVi } from "../time/normalize-vi.js";

/**
 * What Vinh keeps between conversations, as a turn reads it. The store is somebody else's (a pack gives it as
 * `PackDef.conversation.notebook`); without one both blocks are empty and nothing else changes. Each entry is one line in
 * plain Vietnamese. Only turns with staff and the management read them: they may hold things said among colleagues.
 */
export type NotebookPort = {
  /** Questions he asked this person in this thread and still waits on; what they write next counts as said to him. */
  openQuestionsFor(threadId: string, personId: string): string[];
  /** What people told him to keep in mind about this person, this class or this thread, and about what `text` names. */
  standingNotesFor(who: { classId?: string; personId?: string; threadId: string; text?: string }): string[];
};

export const NO_NOTEBOOK: NotebookPort = { openQuestionsFor: () => [], standingNotesFor: () => [] };

/** A tool that did something in this turn, for `unkeptClaim`. `records`: it is no plain read, and it did not refuse. */
type DoneTool = { action: string; records: boolean };

const CLAIMS: { what: string; re: RegExp; kept: (t: DoneTool) => boolean }[] = [
  {
    what: "nói đã hỏi hoặc sẽ hỏi người khác mà chưa gọi công cụ hỏi",
    re: /\b(?:de em|em (?:da|se|vua|moi)) (?:nhan )?hoi\b|\bem hoi\b[^.!?]*\broi (?:em )?(?:bao|nhan)\b|\bi(?:'ve| have| just)? asked (?!you\b)|\b(?:i'll|i will|let me) ask (?!you\b)/u,
    kept: (t) => t.action === "notebook.ask" || t.action === "notebook.list" || t.action === "family.notice",
  },
  {
    what: "nói đã ghi lại hoặc sẽ ghi lại mà chưa gọi công cụ ghi",
    re: /\b(?:de em|em)(?: da| se| vua| xin)? (?:ghi (?:lai|nhan|chu|so|vao)|note)\b|\bda ghi (?:lai|nhan|chu)\b|\bi(?:'ve| have|'ll| will)? (?:noted?|made a note|make a note|written (?:it|that|this) down)\b/u,
    kept: (t) => t.records || t.action === "notebook.list",
  },
  {
    what: "nói đã nhớ hoặc sẽ nhớ mà chưa gọi công cụ nhớ",
    re: /\b(?:de em|em)(?: da| se| vua)? (?:ghi nho|nho (?:roi|ky|dieu nay|cai nay|viec nay|cho lan sau))\b|\bda ghi nho\b|\bi(?:'ve| have|'ll| will) remember(?:ed)?\b/u,
    kept: (t) => (t.records && /^(?:notebook|knowledge)\./u.test(t.action)) || t.action === "notebook.recall",
  },
  {
    what: "nói đã báo hoặc sẽ báo người khác mà chưa báo ai",
    re: /\b(?:de em|em (?:da|se|vua)) (?:bao|chuyen loi)(?: lai)?(?: cho)? (?:co|thay|giao vien|ban quan ly|quan ly|nguoi|anh|chi) (?:\p{L}+ )?(?:phu trach|quan ly|tri|ha|hien|giao vien|biet)\b|\b(?:de em|em (?:da|se|vua)) (?:bao|chuyen)(?: \p{L}+){0,4}? (?:trung tam|ban quan ly|quan ly|bo phan)\b/u,
    kept: (t) => t.records,
  },
  {
    what: "nói đã hủy, duyệt hoặc từ chối một yêu cầu #A mà chưa gọi công cụ nào làm việc đó",
    re: /\b(?:em (?:da|vua) |da |vua |i(?:'ve| have) )(?:huy|bo|duyet|tu choi|cancel(?:led)?|dropped|approved|rejected)\b[^.!?]{0,40}#a\d+/u,
    kept: (t) => t.records,
  },
  {
    what: "hẹn kiểm tra rồi báo lại, mà em không tự quay lại được",
    re: /\b(?:de em|em se) (?:kiem tra|xem|check)[^.!?]{0,30}\b(?:bao|tra loi|nhan) (?:lai|co|thay|anh|chi)\b|\b(?:check|look into it) and (?:get back|let you know)\b/u,
    kept: (t) => t.action === "notebook.ask",
  },
];

/**
 * "Em nhớ thêm ý đó rồi", "em lưu lại luôn nhé", "em đã bổ sung": read with the diacritics, since "nhờ" folds to "nhớ". Not
 * a claim: "em không nhớ", "em nhớ là cô dặn…" (he recalls).
 */
const KEPT_WORDS = /(?<!\p{L})em(?:\s+(?:đã|sẽ|vừa|cũng|xin|mới))*\s+(?:ghi\s+)?(?:nhớ(?!\p{L}|\s+(?:là|rằng|cô|thầy|anh|chị|mình)(?!\p{L}))|lưu(?!\p{L}|\s+ý)|(?<=(?:đã|vừa|mới)\s+)(?:bổ sung|cập nhật)(?!\p{L}))/u;

/**
 * True when the only thing `text` claims is that he will remember: remembering it then makes it honest. Asking or telling someone, or
 * having noted a wish for the builders, is no such claim.
 */
export function onlyClaimsToKeep(text: string): boolean {
  const t = foldVi(text);
  const keeps = (c: { what: string }): boolean => c.what.includes("nhớ");
  return !CLAIMS.some((c) => !keeps(c) && c.re.test(t)) && (CLAIMS.some((c) => keeps(c) && c.re.test(t)) || KEPT_WORDS.test(text.normalize("NFC").toLowerCase()));
}

/** What `text` claims he did or will do that no tool of this turn really did, in words for the model; undefined when honest. */
export function unkeptClaim(text: string, done: readonly DoneTool[]): string | undefined {
  const t = foldVi(text);
  const claim = CLAIMS.find((c) => c.re.test(t) && !done.some(c.kept))?.what;
  if (claim !== undefined) return claim;
  return KEPT_WORDS.test(text.normalize("NFC").toLowerCase()) && !done.some((d) => d.records || d.action === "notebook.recall") ? "nói đã nhớ hoặc đã lưu mà chưa gọi công cụ nhớ" : undefined;
}
