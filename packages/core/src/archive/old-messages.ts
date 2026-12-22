import { appendFile, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Channel, OldMessagesPage } from "../channel/channel.js";
import type { Clock } from "../time/clock.js";

const PAGES_PER_RUN = 100;
/** Between two pages: as slow as a person scrolling up. */
const PAUSE_MS = 3_000;
const MAX_PAGES_PER_GROUP = 60;
const MAX_FAILURES = 3;
/** The copy never outlives this, whatever the setting says. */
const KEEP_MS = 7 * 86_400_000;

type Progress = { startedAt: string; groups: Record<string, { pages: number; messages: number; failures: number; done: boolean; next?: OldMessagesPage["next"] }> };

type Deps = {
  dataDir: string;
  clock: Pick<Clock, "now">;
  log: { info(o: object, msg: string): void; warn(o: object, msg: string): void };
  groups: () => { zaloId: string }[];
  channel: Pick<Channel, "status" | "oldMessages">;
  pause?: () => Promise<void>;
};

/**
 * A temporary copy of what was written in the account's groups before it could listen, for a person to learn from how the
 * centre works. It is apart from the archive and the backups, nothing in the bot reads it, and nothing is ever answered
 * from it. Switched off, or after a week, it is deleted.
 */
export class OldMessages {
  private readonly dir: string;
  constructor(private readonly d: Deps) {
    this.dir = join(d.dataDir, "old-messages");
  }

  async run(on: boolean): Promise<void> {
    if (!on) return rm(this.dir, { recursive: true, force: true });
    const now = this.d.clock.now();
    const p = await this.progress(now);
    if (now.getTime() - new Date(p.startedAt).getTime() > KEEP_MS) {
      // By what is on disk: the account may have left a group since.
      for (const f of await readdir(this.dir)) if (f.endsWith(".jsonl")) await rm(join(this.dir, f), { force: true });
      return;
    }
    if (!this.d.channel.oldMessages) return;
    const waiting = (): { zaloId: string }[] => this.d.groups().filter((g) => p.groups[g.zaloId]?.done !== true);
    if (waiting().length === 0) return;
    for (let i = 0; i < PAGES_PER_RUN && this.d.channel.status().connected; i++) {
      const zaloId = waiting().sort((a, b) => (p.groups[a.zaloId]?.pages ?? 0) - (p.groups[b.zaloId]?.pages ?? 0))[0]?.zaloId;
      if (zaloId === undefined) break;
      if (i > 0) await (this.d.pause?.() ?? new Promise<void>((done) => setTimeout(done, PAUSE_MS)));
      const g = (p.groups[zaloId] ??= { pages: 0, messages: 0, failures: 0, done: false });
      try {
        const page = await this.d.channel.oldMessages(zaloId, g.next);
        const lines = page.messages.map((m) => JSON.stringify({ at: m.at.toISOString(), id: m.msgId, sender: m.senderId, name: m.senderName, self: m.fromSelf, text: m.text, files: m.attachments.length }));
        if (lines.length > 0) await appendFile(join(this.dir, `${zaloId}.jsonl`), `${lines.join("\n")}\n`);
        g.pages++;
        g.messages += lines.length;
        g.next = page.next;
        g.done = page.next === undefined || g.pages >= MAX_PAGES_PER_GROUP;
      } catch (err) {
        g.failures++;
        g.done = g.failures >= MAX_FAILURES;
        this.d.log.warn({ groupId: zaloId, failures: g.failures, err: err instanceof Error ? err.message : String(err) }, "could not read a group's older messages");
      }
      await writeFile(this.progressFile(), JSON.stringify(p));
    }
    if (waiting().length === 0) {
      this.d.log.info({ groups: Object.keys(p.groups).length, messages: Object.values(p.groups).reduce((n, g) => n + g.messages, 0) }, "older messages read");
    }
  }

  private readonly progressFile = (): string => join(this.dir, "progress.json");

  private async progress(now: Date): Promise<Progress> {
    const text = await readFile(this.progressFile(), "utf8").catch(() => undefined);
    if (text !== undefined) {
      try {
        const p = JSON.parse(text) as Progress;
        if (!Number.isNaN(Date.parse(p.startedAt)) && typeof p.groups === "object") return p;
      } catch {
        // unreadable: its age is unknown, so the copy goes and the reading starts afresh
      }
      await rm(this.dir, { recursive: true, force: true });
    }
    await mkdir(this.dir, { recursive: true });
    const fresh: Progress = { startedAt: now.toISOString(), groups: {} };
    await writeFile(this.progressFile(), JSON.stringify(fresh));
    return fresh;
  }
}
