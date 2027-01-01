import type { DownloadedMedia } from "../channel/channel.js";
import type { z } from "zod";
import type { AiClient } from "../ai/types.js";
import type { Alerts } from "../alerts/alerts.js";
import type { Archive } from "../archive/archive.js";
import type { Channel, ChannelStatus, MessageRef, OutgoingMessage } from "../channel/channel.js";
import type { AnyActionDef } from "../commands/action.js";
import type { AskPort, CommandBus } from "../commands/bus.js";
import type { ActionNames, RuleIntent } from "../commands/intent.js";
import type { ModeRegistry } from "../commands/modes.js";
import type { Mode, Requester } from "../commands/types.js";
import type { Bi } from "../i18n/lang.js";
import type { SkillSet } from "../conversation/agent.js";
import type { NotebookPort } from "../conversation/notebook.js";
import type { FamilyCheckInput } from "../conversation/turn.js";
import type { Db } from "../db/database.js";
import type { Migration } from "../db/migrate.js";
import type { Directory } from "../directory/directory.js";
import type { MainClearance } from "../outbox/gate.js";
import type { MediaPort } from "../media/store.js";
import type { EventBus } from "../events/bus.js";
import type { CoreEvents } from "../events/types.js";
import type { Broadcasts, BroadcastMessage } from "../outbox/broadcast.js";
import type { Drafts } from "../outbox/drafts.js";
import type { EnqueueOptions, EnqueueResult, Outbox, Priority } from "../outbox/outbox.js";
import type { Pinned } from "../pipeline/relevance.js";
import type { FieldMeta, SettingsRegistry } from "../settings/settings.js";
import type { Clock } from "../time/clock.js";
import type { FeatureDb } from "./guarded-db.js";
import type { TemplatesPort } from "./templates.js";

/** Persisted one-off timers (scheduler/scheduler.ts); tests use a fake. */
export interface SchedulePort {
  once(key: string, at: Date, handlerId: string, payload: unknown): void;
  cancel(key: string): void;
  registerHandler(handlerId: string, fn: (payload: unknown) => Promise<void>): void;
}

export type PlatformLog = {
  info(obj: Record<string, unknown>, msg?: string): void;
  warn(obj: Record<string, unknown>, msg?: string): void;
  error(obj: Record<string, unknown>, msg?: string): void;
};

/** What the heartbeat reports, as far as a pack needs it for a status line. */
type PlatformHealth = {
  phase: string;
  version: string;
  dryRun: boolean;
  channel: ChannelStatus;
  queue: { queued: number; drafts: number };
  /** Why family sends are held (clock check), when they are, in Vietnamese and English. */
  familyHold?: string;
  familyHoldEn?: string;
  /** Why the bot is not working normally, in Vietnamese and English. */
  reasonVi?: string;
  reasonEn?: string;
};

/** The injected core services. Packs build their own services from it; features get a narrowed `FeatureCtx`. */
export type Platform = {
  db: Db;
  clock: Clock;
  log: PlatformLog;
  settings: SettingsRegistry;
  events: EventBus<Record<string, any>>; // eslint-disable-line @typescript-eslint/no-explicit-any
  directory: Directory;
  outbox: Outbox;
  broadcasts: Broadcasts;
  drafts: Drafts;
  commands: CommandBus;
  modes: ModeRegistry;
  intents: ActionNames;
  ai: AiClient;
  ask: AskPort;
  schedule: SchedulePort;
  /** Read-only view of the channel for packs: the groups the account is in, their members and whether it is connected. */
  channel: Pick<Channel, "listGroups" | "groupMembers" | "status" | "oldMessages" | "unsend">;
  /** Photos and files of messages, downloaded once and kept in `data/media` for 30 days. Rejects only with `MediaError`. */
  media: MediaPort;
  /** What the archive holds about a person's messages (text only where the consent rules stored it). */
  archive: Pick<Archive, "memberActivity" | "recent">;
  /** The control and test group ids pinned on this machine (by the admin page); empty until the admin picks them. */
  pinned: () => Pinned;
  /** Zalo ids of the machine's admins (`admins` in machine.yaml). */
  admins: () => string[];
  /** The stored alerts, for a pack that passes some of them on. */
  alerts: Pick<Alerts, "since">;
  /** The bot's health now (phase, version, channel, queue). */
  health: () => PlatformHealth;
  /**
   * The hold set when Zalo refuses the account (every send stopped): its reason, and `lift()` for "tiếp tục gửi" after
   * its approval (false when nothing was held).
   */
  sendHold: { reason(): { vi: string; en: string } | undefined; lift(): boolean };
  /** Reads a stored secret; undefined when it is not set. */
  secrets: { get(name: string): Promise<string | undefined> };
  /** The HTTP client for packs (replaced in tests). */
  fetch: typeof fetch;
  /** Folder that holds `migrations/` and bundled templates: repo paths in development, `assets/` in a bundle. */
  assetsRoot: string;
};

export type FeatureCtx<S = unknown> = {
  feature: string;
  /**
   * Queues a message through the outbox under this feature (shadow mode stores a draft). To a class's main group it goes
   * only with `cleared` (one of the posts the centre allows); without it the management is asked first.
   */
  send(m: OutgoingMessage, o: { idempotencyKey: string; priority?: Priority; notBefore?: Date; deadline?: Date; cleared?: MainClearance; /** Only a draft, whatever the mode (a class he has not started with). */ draft?: boolean; /** A person said yes to this very message earlier: it goes also in shadow. Inside a command they agreed to it is set by itself. */ asked?: boolean; /** Who is spoken to, when not whom the thread is read by (EnqueueOptions). */ reader?: EnqueueOptions["reader"] }): EnqueueResult;
  /**
   * Queues a reaction (an emoji on a message) through the outbox under this feature, like `send`: in shadow it is a draft
   * that never reaches Zalo, off drops it, and the same key reacts once.
   */
  react(ref: MessageRef, emoji: string, o: { idempotencyKey: string; priority?: Priority }): EnqueueResult;
  /**
   * The photo or file of a message, on disk (`data/media`, kept 30 days; the same attachment is downloaded once). Fails
   * only with `MediaError`: catch it and ask the person to send it again, never let it end the handler.
   */
  media: MediaPort;
  broadcast: {
    create(b: { threadIds: string[]; message: BroadcastMessage; requestedBy: string }): ReturnType<Broadcasts["create"]>;
  };
  /** Reads anywhere; writes only to `f_<id>_` tables. */
  db: FeatureDb;
  /**
   * The AI gateway. `ai.spend()` reads this month's spending (total, per feature, today) against the cap; a feature with
   * a share in `ai.featureMonthlyUsd` is refused (`AiBudgetError`, period "feature") once its share is used up.
   */
  ai: AiClient;
  ask: AskPort;
  directory: Directory;
  /** Handler ids and keys are namespaced with the feature id. */
  schedule: SchedulePort;
  /** This feature's settings, with overrides applied. */
  settings: { get<T>(classId?: string): T };
  log: PlatformLog;
  audit: { record(e: { action: string; args?: unknown; status: string; reason: string; result?: unknown }): void };
  clock: Pick<Clock, "now">;
  templates: TemplatesPort;
  /** The pack's shared services (built once). */
  pack: S;
  /**
   * The guide to the account for this person here (commands/guide.ts): what they may ask for, or the details of one
   * task (`topic`: a feature or an action in their words). `self`: the asking action, left out of the list.
   */
  guide(requester: Requester, o?: { topic?: string; self?: string }): Bi;
  /**
   * What the account does by itself, feature by feature, as far as it runs and this person may hear of it here. `about`: the ones nearest to these
   * words. The features' own descriptions: they are what he says of himself, so they have to be true.
   */
  duties(requester: Requester, about?: string): Duty[];
};

export type Duty = { id: string; title: Bi; description: Bi };

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyEvent = any;

export type Observer = {
  id: string;
  /** A core event name, or one of the pack's declared events. */
  on: string;
  filter?: (e: AnyEvent) => boolean;
  handle: (ctx: FeatureCtx<AnyEvent>, e: AnyEvent) => Promise<void>;
};

/** Typed way to write an observer of a core event. */
export function defineObserver<K extends keyof CoreEvents, S = unknown>(o: {
  id: string;
  on: K;
  filter?: (e: CoreEvents[K]) => boolean;
  handle: (ctx: FeatureCtx<S>, e: CoreEvents[K]) => Promise<void>;
}): Observer {
  return o;
}

/** When a job runs: a cron expression (croner syntax, read in Asia/Ho_Chi_Minh) or one instant. */
export type ScheduleSpec = { cron: string } | { at: Date };

/** A recurring (or one-off) job. The scheduler runs it; the host only collects it. */
export type JobDef = {
  id: string;
  /** Called with the feature's effective settings (for `classId` when the job is per class); re-read after `regenerate`. */
  schedule: (settings: unknown, classId?: string) => ScheduleSpec;
  /** One schedule per class, from the pack's class list. */
  perClass?: boolean;
  /** How long after its due time a missed run still happens (late). Beyond it the run is skipped and reported. */
  catchUpMinutes: number;
  run: (ctx: FeatureCtx<AnyEvent>, info: { classId?: string; scheduledFor: Date; late: boolean }) => Promise<void>;
};

export type FeatureDef = {
  /** kebab-case */
  id: string;
  version: string;
  title: { vi: string; en: string };
  /** One plain sentence on what the feature does, in both languages, shown under its title on the admin page's Features list. */
  description?: { vi: string; en: string };
  /** Where the feature's rules come from (document sections). */
  source: string[];
  /** `fields`: the settings people may see and change on the admin page (an allowlist; see `FieldMeta`). */
  settings: { schema: z.ZodType; defaults: unknown; fields?: Record<string, FieldMeta> };
  /** Secrets (by name) the pack's services may read. Any other name is refused. */
  secrets?: string[];
  /** Hosts the pack's services may call with `fetch`. Any other host is refused. */
  hosts?: string[];
  /**
   * "shadow" (a feature starts by only drafting), or "auto" for a feature marked `managementOnly` or `onRequest`: drafts of messages
   * that only the management reads, or that somebody asked for, would hide its replies without protecting anyone.
   */
  defaultMode: Mode;
  /**
   * The feature writes only to the management: the control group, the test group, direct messages to the management
   * or alerts; or to a colleague, because one of them asked for it (a question, a reminder). Anything it may send to
   * families or staff groups by itself waits for an approval first. Only such a feature may start in "auto".
   */
  managementOnly?: boolean;
  /**
   * The feature writes to families and staff groups only what somebody asks him to send, never by itself: what it would send unasked stays a draft
   * whatever its mode. So there is nothing for "Vinh bắt đầu đi" to turn on, and it may start in "auto".
   */
  onRequest?: boolean;
  /** Has a switch of its own on the dashboard: "Vinh bắt đầu đi" does not turn it on. */
  ownSwitch?: boolean;
  /** The highest mode this feature may ever run in. */
  maxMode?: Mode;
  actions?: AnyActionDef[];
  observers?: Observer[];
  jobs?: JobDef[];
  intents?: RuleIntent[];
  /** Folder with `<lang>/<name>.md` and `<name>.sample.json`; relative paths resolve against `assetsRoot`. */
  templatesDir?: string;
  migrations?: Migration[];
  selfTest?: (ctx: FeatureCtx<AnyEvent>) => Promise<void>;
  /**
   * Called once on the first start after a restore, before jobs, sends and broadcasts start: the restored database is
   * older than what happened, so the feature drops its own pending work that was due before `now` and may already have
   * run (prefer loss over a duplicate). Returns how many items it dropped, for the owner's restore summary.
   */
  afterRestore?: (ctx: FeatureCtx<AnyEvent>, now: Date) => number;
};

export function defineFeature(f: FeatureDef): FeatureDef {
  return f;
}

/** Something that lives elsewhere and is kept beside the bot's own backups (backup/nightly.ts). */
export type Kept = {
  /** What its files are called: `<name>-<day>-<time>.<ending>`. */
  name: string;
  ending: string;
  titleVi: string;
  titleEn: string;
  /** Writes all of it into `file`; false when there is nothing to keep. */
  write: (file: string) => Promise<boolean>;
};

export type PackDef<S = unknown> = {
  id: string;
  migrations: Migration[];
  services: (platform: Platform) => S;
  features: FeatureDef[];
  /** Path of the pack's defaults file (YAML). Values there override a feature's code defaults. */
  defaultsYaml?: string;
  /** Event names the pack emits and its observers may subscribe to. */
  events?: string[];
  /**
   * What the pack's name rules read a group name as (for example "main", "private", "one_to_one", "unknown"), so the
   * admin page can refuse a family group the directory does not know yet.
   */
  recognizeGroupKind?: (name: string, settings: Pick<SettingsRegistry, "effective">) => string;
  /**
   * The pack's own check in `self-test`, beside each feature's: for what the whole pack needs on this machine (native
   * libraries such as the image and PDF ones), so a release or image where they do not load fails its self-test.
   */
  selfTest?: () => Promise<void>;
  /** Turns a downloaded photo in a format nothing here opens into one that can be opened; undefined when it needs no change. */
  convertMedia?: (file: DownloadedMedia) => Promise<DownloadedMedia | undefined>;
  /** Whether the pack can open the centre's files (Google Sheets), and the address to share a file with, for the dashboard. Never the key. */
  fileAccess?(services: S): Promise<{ state: "missing" | "unreadable" | "failing" | "ok"; email?: string; detail?: string }>;
  /** What lives elsewhere and goes into the off-site folder every night, encrypted like the bot's own backup. */
  keeps?(services: S): Kept[];
  /** What the conversation needs to know of the pack (conversation/turn.ts). */
  conversation?: {
    /** Lines in plain Vietnamese about the live state, for the truthful sheet of what works now (which class data is entered…). */
    state?(services: S, now: Date): string[];
    /** What he cannot do at all at this centre, for the same sheet. */
    cannot?(services: S, now: Date): string[];
    /** The tools of the staff in parts he opens when he needs them (conversation/agent.ts); without it they are searched. */
    skills?: SkillSet;
    /** What Vinh keeps between conversations: open questions and standing notes (conversation/notebook.ts). */
    notebook?(services: S): NotebookPort;
    /**
     * The first pages of a file somebody sent (PDF, Word, a scan…), as picture files under the media folder, and how many pages it has;
     * `problem`: why there are none, in Vietnamese; `book`: it has too many, so none was opened.
     */
    pages?: (file: { path: string; mime: string }, now: Date) => Promise<{ images: string[]; pages: number; problem?: string; book?: boolean }>;
    /** The feature that answers families: while it only drafts, nothing he says in a family's group goes out. */
    familyFeature?: string;
    /** Why a reply to a family states something the tools did not return, or undefined when it may be sent. */
    checkFamilyReply?: (i: FamilyCheckInput) => string | undefined;
  };
  /**
   * Role-grant scopes wider than one class that cover a class (for example its level: "B2" for "B2.2"), so a plain
   * `role:x` rule lets a level's grant act on the level's classes.
   */
  classScopes?: (classId: string) => readonly string[];
};

export function definePack<S>(p: PackDef<S>): PackDef<S> {
  return p;
}

export const FEATURE_ID = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
