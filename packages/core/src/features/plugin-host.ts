import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { AuditLog } from "../commands/audit.js";
import { isAsked, CommandBus, type AskPort } from "../commands/bus.js";
import { ModeRegistry } from "../commands/modes.js";
import type { Bi } from "../i18n/lang.js";
import { ActionNames } from "../commands/intent.js";
import { registerCommandSettings } from "../commands/settings.js";
import { MODE_ORDER, type Requester } from "../commands/types.js";
import { placeOf, rankOf, type Place, type Rank } from "../commands/access.js";
import { buildGuide } from "../commands/guide.js";
import { nearest } from "../conversation/agent.js";
import { openDatabase, type Db } from "../db/database.js";
import { createdTables, lintAdditive, lintFeatureTables } from "../db/additive-lint.js";
import { migrate, MigrationError, type Migration } from "../db/migrate.js";
import { Archive } from "../archive/archive.js";
import { Directory } from "../directory/directory.js";
import { EventBus } from "../events/bus.js";
import { CORE_EVENT_NAMES } from "../events/types.js";
import { currentCorrelationId, newCorrelationId } from "../log/correlation.js";
import { Broadcasts } from "../outbox/broadcast.js";
import { Drafts } from "../outbox/drafts.js";
import { Outbox } from "../outbox/outbox.js";
import { MediaError } from "../channel/channel.js";
import { registerOutboxSettings } from "../outbox/settings.js";
import { coreMigrations } from "../settings/core-migrations.js";
import { loadDefaultsYaml, SettingsRegistry } from "../settings/settings.js";
import type { AiClient } from "../ai/types.js";
import type { Clock } from "../time/clock.js";
import { FEATURE_ID, type FeatureCtx, type FeatureDef, type JobDef, type PackDef, type Platform, type PlatformLog, type SchedulePort } from "./feature.js";
import { guardDb } from "./guarded-db.js";
import { loadTemplates, renderTemplate, TemplateError, type LoadedTemplate } from "./templates.js";

/** `reasonVi`/`reasonEn`: why a feature did not load, for people (the admin page, the alert, the control room). */
/** How many of his own jobs are told at a time, in full. */
const DUTIES = 4;

export type LoadReport = { loaded: string[]; failed: { id: string; reasonVi: string; reasonEn: string }[] };
type HostReport = LoadReport & {
  jobs: { feature: string; job: JobDef }[];
};
type HostOptions = {
  /** Applied first (idempotent). Compose normally migrates the core schema itself and leaves these out. */
  coreMigrations?: Migration[];
  aiMigrations?: Migration[];
};

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => v !== null && typeof v === "object" && !Array.isArray(v);

/** YAML values win over code defaults; objects merge key by key, everything else is replaced. */
function deepMerge(base: unknown, over: unknown): unknown {
  if (!isObj(base) || !isObj(over)) return over === undefined ? base : over;
  const out: Obj = { ...base };
  for (const [k, v] of Object.entries(over)) out[k] = deepMerge(base[k], v);
  return out;
}

const rank = (m: string): number => MODE_ORDER.indexOf(m as never);
const msgOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

type Prepared = { def: FeatureDef; defaults: unknown; templates: LoadedTemplate[]; migrations: Migration[]; owned: Set<string> };

const MAX_REDIRECTS = 5;

export class PluginHost {
  private readonly loaded: string[] = [];
  private readonly failed: { id: string; reasonVi: string; reasonEn: string }[] = [];
  private readonly jobs: { feature: string; job: JobDef }[] = [];
  private readonly ctxs = new Map<string, FeatureCtx>();
  private readonly restoreHooks: { feature: string; run: (now: Date) => number }[] = [];
  private readonly templates = new Map<string, LoadedTemplate[]>();
  private services: unknown;
  private didLoad = false;

  constructor(
    private readonly platform: Platform,
    private readonly opts: HostOptions = {},
  ) {
    // The command bus builds an action's approval text; it reads the feature's templates through the host.
    platform.commands.templatesOf = (feature) => this.ctxs.get(feature)?.templates;
  }

  private summary(): LoadReport {
    return { loaded: [...this.loaded], failed: [...this.failed] };
  }

  report(): HostReport {
    return { loaded: [...this.loaded], failed: [...this.failed], jobs: [...this.jobs] };
  }

  /**
   * Runs every loaded feature's `afterRestore` (see FeatureDef) and returns how many items they dropped in all. A hook
   * that throws is logged and counts nothing; the others still run.
   */
  afterRestore(now: Date): number {
    let n = 0;
    for (const h of this.restoreHooks) {
      try {
        n += h.run(now);
      } catch (err) {
        this.platform.log.warn({ feature: h.feature, err: err instanceof Error ? err.message : String(err) }, "afterRestore failed");
      }
    }
    return n;
  }

  /** The pack's shared services, once loaded. */
  packServices(): unknown {
    return this.services;
  }

  /** The context of a loaded feature (for the self-test and the admin page). */
  ctxOf(id: string): FeatureCtx | undefined {
    return this.ctxs.get(id);
  }

  templatesOf(id: string): LoadedTemplate[] {
    return this.templates.get(id) ?? [];
  }

  /**
   * Loads the features of `pack` named in `enabled`. One feature failing never stops the others.
   * Order: core, ai, pack, then each feature's migrations in load order.
   */
  load(pack: PackDef<unknown>, enabled: string[]): LoadReport {
    if (this.didLoad) throw new Error("PluginHost.load can only be called once");
    this.didLoad = true;
    const p = this.platform;

    const ids = pack.features.map((f) => f.id);
    for (const id of enabled) if (!ids.includes(id)) p.log.warn({ feature: id, pack: pack.id }, "enabled feature is not in the pack; ignored");
    const candidates = pack.features.filter((f) => enabled.includes(f.id));

    const failAll = (reasonVi: string, reasonEn: string, err: string): LoadReport => {
      for (const f of candidates) this.fail(f.id, reasonVi, reasonEn, err);
      return this.summary();
    };

    const packOwner = `pack:${pack.id}`;
    const ownerOrder = ["core", "ai", packOwner, ...candidates.map((f) => f.id)];
    const packMigrations = pack.migrations.map((m) => ({ ...m, owner: packOwner }));
    const packLint = packMigrations.flatMap((m) => lintAdditive(m.sql));
    if (packLint.length > 0) return failAll("Cập nhật cơ sở dữ liệu của gói không hợp lệ.", "The pack's database update is not valid.", packLint.join("; "));
    const coreAi = [
      ...(this.opts.coreMigrations ?? []).map((m) => ({ ...m, owner: "core" })),
      ...(this.opts.aiMigrations ?? []).map((m) => ({ ...m, owner: "ai" })),
    ];
    const base = migrate(p.db, [...coreAi, ...packMigrations], { ownerOrder, clock: p.clock });
    // A broken core or ai schema stops the bot: nothing can run on it.
    const broken = base.failures.find((f) => f.owner === "core" || f.owner === "ai");
    if (broken) throw new MigrationError(broken.owner, broken.id, broken.error);
    const packFailure = base.failures.find((f) => f.owner === packOwner);
    if (packFailure) return failAll("Cập nhật cơ sở dữ liệu của gói thất bại.", "The pack's database update failed.", packFailure.error.message);

    // The pack names its defaults file; in a release bundle the file is `assets/config/<pack id>.yaml`.
    const bundled = join(p.assetsRoot, "config", `${pack.id}.yaml`);
    const yamlPath = pack.defaultsYaml ?? (existsSync(bundled) ? bundled : undefined);
    let yaml: ReturnType<typeof loadDefaultsYaml> | undefined;
    if (yamlPath) {
      try {
        yaml = loadDefaultsYaml(yamlPath);
      } catch (e) {
        return failAll("Không đọc được tệp cài đặt mặc định của gói.", "The pack's default settings file could not be read.", msgOf(e));
      }
    }

    let services: unknown;
    try {
      services = pack.services(this.scoped(candidates));
      this.services = services;
    } catch (e) {
      return failAll("Không khởi tạo được các dịch vụ chung của gói.", "The pack's shared services could not be set up.", msgOf(e));
    }

    // Validate every feature (no side effects), then migrate the valid ones together.
    const prepared: Prepared[] = [];
    const seenIds = new Set<string>();
    const claimedActions = new Set<string>();
    const packEvents = new Set(pack.events ?? []);
    for (const def of candidates) {
      const checked = this.validate(def, yaml?.values[def.id], ids, seenIds, claimedActions, packEvents);
      seenIds.add(def.id);
      if ("reasonVi" in checked) this.fail(def.id, checked.reasonVi, checked.reasonEn, checked.reasonEn);
      else {
        for (const a of def.actions ?? []) claimedActions.add(a.id);
        prepared.push({ def, ...checked });
      }
    }

    const featureMigrations = prepared.flatMap((x) => x.migrations);
    const result = migrate(p.db, featureMigrations, { ownerOrder, clock: p.clock });
    const migrationFailed = new Map(result.failures.map((f) => [f.owner, f.error.message]));

    for (const x of prepared) {
      const err = migrationFailed.get(x.def.id);
      if (err !== undefined) {
        this.fail(x.def.id, "Cập nhật cơ sở dữ liệu của tính năng thất bại.", "The feature's database update failed.", err);
        continue;
      }
      try {
        this.register(x, pack, services);
        this.loaded.push(x.def.id);
      } catch (e) {
        this.fail(x.def.id, `Không đăng ký được tính năng: ${msgOf(e)}`, `The feature could not be registered: ${msgOf(e)}`, msgOf(e));
      }
    }
    return this.summary();
  }

  /** The platform as the pack's services see it: secrets and network hosts limited to what the enabled features declare. */
  private scoped(features: FeatureDef[]): Platform {
    const p = this.platform;
    const secrets = new Set(features.flatMap((f) => f.secrets ?? []));
    const hosts = new Set(features.flatMap((f) => f.hosts ?? []));
    return {
      ...p,
      secrets: {
        get: (name) => (secrets.has(name) ? p.secrets.get(name) : Promise.reject(new Error(`Secret "${name}" is not declared by any feature of the pack`))),
      },
      // Only a string or URL is accepted (a Request would carry its own method, headers and body past the checks).
      fetch: async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
        if (typeof input !== "string" && !(input instanceof URL)) throw new Error("fetch takes a URL or a string, not a Request");
        // Every hop (the first request and each redirect) must be https, on a declared host, on the default port, with no user info.
        const check = (raw: string | URL, base?: string | URL): URL => {
          let u: URL;
          try {
            u = new URL(raw, base);
          } catch {
            throw new Error("The address is not an absolute URL");
          }
          if (u.username !== "" || u.password !== "") throw new Error("A URL with user info is not allowed");
          if (u.protocol !== "https:" || !hosts.has(u.hostname) || (u.port !== "" && u.port !== "443")) {
            throw new Error(`Host "${u.host}" is not declared by any feature of the pack`);
          }
          return u;
        };
        let current = check(input);
        let req: NonNullable<Parameters<typeof fetch>[1]> = { ...init, redirect: "manual" };
        for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
          const res = await p.fetch(current.toString(), req);
          const location = res.headers.get("location");
          if (![301, 302, 303, 307, 308].includes(res.status) || location === null) return res;
          await res.body?.cancel().catch(() => undefined);
          const next = check(location, current);
          const method = (req.method ?? "GET").toUpperCase();
          if (res.status === 307 || res.status === 308) {
            const b = req.body;
            if (typeof b === "object" && b !== null && (b instanceof ReadableStream || Symbol.asyncIterator in b)) throw new Error("A streamed body cannot be sent again after a redirect");
          } else if (res.status === 303 ? method !== "HEAD" : method === "POST") {
            // As browsers do: a 303 (not HEAD), or a 301/302 after POST, continues as a GET without a body.
            req = { ...req, method: "GET" };
            delete (req as { body?: unknown }).body;
          }
          if (next.origin !== current.origin && req.headers !== undefined) {
            // Credentials never travel to another origin.
            const h = new Headers(req.headers);
            for (const name of ["authorization", "cookie", "proxy-authorization"]) h.delete(name);
            req = { ...req, headers: h };
          }
          current = next;
        }
        throw new Error("Too many redirects");
      },
    };
  }

  private fail(id: string, reasonVi: string, reasonEn: string, detail: string): void {
    this.failed.push({ id, reasonVi, reasonEn });
    this.platform.log.error({ feature: id, reason: detail }, "feature failed to load");
  }

  /** Everything that can be checked without side effects: a Vietnamese reason, or what the feature needs to load. */
  private validate(
    def: FeatureDef,
    yamlValues: unknown,
    allIds: string[],
    seenIds: Set<string>,
    claimedActions: Set<string>,
    packEvents: Set<string>,
  ): { reasonVi: string; reasonEn: string } | Omit<Prepared, "def"> {
    const reject = (reasonVi: string, reasonEn: string): { reasonVi: string; reasonEn: string } => ({ reasonVi, reasonEn });
    const p = this.platform;
    if (!FEATURE_ID.test(def.id)) return reject(`Mã tính năng "${def.id}" không hợp lệ (chỉ dùng chữ thường, số và dấu gạch ngang).`, `The feature id "${def.id}" is not valid (lower-case letters, digits and hyphens only).`);
    if (seenIds.has(def.id)) return reject(`Mã tính năng "${def.id}" bị trùng.`, `The feature id "${def.id}" is used twice.`);
    const longer = allIds.find((o) => o.startsWith(`${def.id}-`));
    if (longer) return reject(`Mã tính năng "${def.id}" là phần đầu của mã "${longer}", nên hai tính năng có thể dùng chung tên bảng.`, `The feature id "${def.id}" is the start of "${longer}", so the two features could share table names.`);
    const startsAuto = def.defaultMode === "auto" && (def.managementOnly === true || def.onRequest === true);
    if (def.defaultMode !== "shadow" && !startsAuto) {
      return reject(
        `Tính năng phải khởi động ở chế độ shadow (hoặc auto nếu chỉ gửi cho ban quản lý, hay chỉ gửi khi có người nhờ), không phải "${def.defaultMode}".`,
        `A feature must start in shadow mode (or auto when it writes only to the management, or only when asked), not "${def.defaultMode}".`,
      );
    }
    if (def.maxMode !== undefined && rank(def.maxMode) < rank(def.defaultMode)) return reject(`Chế độ tối đa "${def.maxMode}" thấp hơn chế độ mặc định.`, `The highest mode "${def.maxMode}" is below the default mode.`);

    const actionIds = new Set<string>();
    for (const a of def.actions ?? []) {
      if (a.feature !== def.id) return reject(`Thao tác "${a.id}" thuộc tính năng "${a.feature}", không phải "${def.id}".`, `Action "${a.id}" belongs to feature "${a.feature}", not "${def.id}".`);
      if (actionIds.has(a.id) || claimedActions.has(a.id) || p.commands.has(a.id)) return reject(`Thao tác "${a.id}" bị trùng.`, `Action "${a.id}" is used twice.`);
      actionIds.add(a.id);
    }
    const observerIds = new Set<string>();
    for (const o of def.observers ?? []) {
      if (observerIds.has(o.id)) return reject(`Bộ quan sát "${o.id}" bị trùng.`, `Observer "${o.id}" is used twice.`);
      observerIds.add(o.id);
      if (!(CORE_EVENT_NAMES as readonly string[]).includes(o.on) && !packEvents.has(o.on)) return reject(`Bộ quan sát "${o.id}" theo dõi sự kiện không có: "${o.on}".`, `Observer "${o.id}" listens to an event that does not exist: "${o.on}".`);
    }
    const jobIds = new Set<string>();
    for (const j of def.jobs ?? []) {
      if (jobIds.has(j.id)) return reject(`Công việc định kỳ "${j.id}" bị trùng.`, `Scheduled job "${j.id}" is used twice.`);
      jobIds.add(j.id);
    }

    const migrations: Migration[] = [];
    const migrationIds = new Set<string>();
    for (const m of def.migrations ?? []) {
      if (migrationIds.has(m.id)) return reject(`Bản cập nhật cơ sở dữ liệu "${m.id}" bị trùng.`, `Database update "${m.id}" is used twice.`);
      migrationIds.add(m.id);
      const problems = [...lintAdditive(m.sql), ...lintFeatureTables(m.sql, def.id, allIds)];
      if (problems.length > 0) return reject(`Bản cập nhật cơ sở dữ liệu "${m.id}" không hợp lệ: ${problems.join("; ")}.`, `Database update "${m.id}" is not valid: ${problems.join("; ")}.`);
      migrations.push({ ...m, owner: def.id });
    }

    const defaults = deepMerge(def.settings.defaults, yamlValues);
    const parsed = def.settings.schema.safeParse(defaults);
    if (!parsed.success) {
      const issues = (whole: string): string => parsed.error.issues.map((i) => `${i.path.join(".") || whole}: ${i.message}`).join("; ");
      return reject(`Cài đặt mặc định không hợp lệ: ${issues("(chung)")}.`, `The default settings are not valid: ${issues("(whole)")}.`);
    }

    let templates: LoadedTemplate[] = [];
    if (def.templatesDir !== undefined) {
      try {
        templates = loadTemplates(isAbsolute(def.templatesDir) ? def.templatesDir : join(p.assetsRoot, def.templatesDir));
      } catch (e) {
        return reject(`Mẫu tin nhắn lỗi: ${msgOf(e)}`, `A message template is broken: ${msgOf(e)}`);
      }
    }
    const owned = new Set(migrations.flatMap((m) => createdTables(m.sql)));
    return { defaults, templates, migrations, owned };
  }

  /** Applies a validated feature. If anything throws midway, what was already applied is undone and the error is rethrown. */
  private register(x: Prepared, pack: PackDef<unknown>, services: unknown): void {
    const p = this.platform;
    const { def } = x;
    const undo: (() => void)[] = [];
    try {
      const ctx = this.makeCtx(def, pack, services, x.templates, x.owned);
      if (def.afterRestore) {
        const hook = { feature: def.id, run: (now: Date) => def.afterRestore!(ctx, now) };
        this.restoreHooks.push(hook);
        undo.push(() => this.restoreHooks.splice(this.restoreHooks.indexOf(hook), 1));
      }
      for (const a of def.actions ?? []) {
        // The action runs with its feature's context beside the bus's own (db, settings, templates, pack services).
        const readBack = a.readBack?.bind(a) as ((args: unknown, c: unknown, asker?: Requester) => Bi | undefined) | undefined;
        const prepare = a.prepare?.bind(a) as ((args: unknown, c: unknown) => Promise<void>) | undefined;
        const opens = a.opens?.bind(a);
        p.commands.register({ ...a, run: (actx, args) => a.run({ ...actx, feature: ctx }, args), ...(prepare ? { prepare: (args: unknown) => prepare(args, ctx) } : {}), ...(readBack ? { readBack: (args: unknown, _: unknown, asker?: Requester) => readBack(args, ctx, asker) } : {}), ...(opens ? { opens: (seen) => opens(seen, ctx) } : {}) });
        undo.push(() => p.commands.unregister(a.id));
      }
      if (def.intents?.length) {
        p.intents.add(def.intents);
        undo.push(() => p.intents.remove(def.intents!));
      }
      for (const o of def.observers ?? []) {
        const off = p.events.on(o.on, async (e: unknown) => {
          try {
            if (p.modes.get(def.id) === "off") return;
            if (o.filter && !o.filter(e)) return;
            await o.handle(ctx, e);
          } catch (err) {
            p.log.error({ feature: def.id, observer: o.id, err }, "observer failed");
          }
        });
        undo.push(off);
      }
      // Settings and modes have no undo, so they go last: nothing after them can fail.
      p.settings.register(def.id, def.settings.schema, x.defaults, def.settings.fields ? { fields: def.settings.fields } : {});
      p.modes.declare(def.id, { defaultMode: def.defaultMode, title: def.title, ...(def.maxMode ? { maxMode: def.maxMode } : {}), ...(def.managementOnly ? { managementOnly: true } : {}), ...(def.onRequest ? { onRequest: true } : {}), ...(def.ownSwitch ? { ownSwitch: true } : {}) });
      this.templates.set(def.id, x.templates);
      this.ctxs.set(def.id, ctx);
      for (const job of def.jobs ?? []) this.jobs.push({ feature: def.id, job });
    } catch (err) {
      for (const u of undo.reverse()) u();
      this.templates.delete(def.id);
      this.ctxs.delete(def.id);
      throw err;
    }
  }

  /**
   * The feature's own questions follow its mode: in shadow the question is stored as a draft and the returned ask
   * never resolves; off drops it. (Approvals the command bus opens use the platform's AskPort directly.)
   */
  private modalAsk(feature: string): AskPort {
    const p = this.platform;
    return {
      openApproval: (o) => {
        const mode = p.modes.get(feature);
        if (mode !== "shadow" && mode !== "off") return p.ask.openApproval(o);
        const id = `draft:${randomUUID()}`;
        if (mode === "shadow") {
          const a = o.approver;
          const threadId = a.threadId ?? a.zaloIds?.[0] ?? "control-room";
          p.outbox.enqueue(
            { threadId, threadKind: a.threadId === undefined && a.zaloIds?.[0] !== undefined ? "user" : "group", text: o.textVi },
            { priority: 1, idempotencyKey: `ask-draft:${id}`, feature, correlationId: currentCorrelationId() ?? newCorrelationId(), forceDraft: true },
          );
        }
        return { id, code: mode === "shadow" ? "#A(nháp)" : "" };
      },
      isApproved: (askId) => (askId.startsWith("draft:") ? false : p.ask.isApproved(askId)),
    };
  }

  private makeCtx(def: FeatureDef, pack: PackDef<unknown>, services: unknown, templates: LoadedTemplate[], owned: Set<string>): FeatureCtx {
    const p = this.platform;
    const id = def.id;
    const log: PlatformLog = {
      info: (o, m) => p.log.info({ feature: id, ...o }, m),
      warn: (o, m) => p.log.warn({ feature: id, ...o }, m),
      error: (o, m) => p.log.error({ feature: id, ...o }, m),
    };
    const audit = new AuditLog(p.db);
    const byName = new Map(templates.map((t) => [`${t.lang}/${t.name}`, t.source]));
    const schedule: SchedulePort = {
      once: (key, at, handlerId, payload) => p.schedule.once(`${id}:${key}`, at, `${id}:${handlerId}`, payload),
      cancel: (key) => p.schedule.cancel(`${id}:${key}`),
      registerHandler: (handlerId, fn) => p.schedule.registerHandler(`${id}:${handlerId}`, fn),
    };
    /** Who asks, and where. */
    const standing = (r: Requester): { rank: Rank; place: Place } =>
      r.kind === "person"
        ? { rank: rankOf(p.directory.rolesOf(r.zaloId).map((x) => x.role)), place: placeOf(r.threadId, r.zaloId, p.directory.group(r.threadId), p.pinned()) }
        : { rank: "admin", place: "control" };
    return {
      feature: id,
      send: (m, o) => {
        const asked = o.asked === true || isAsked(id);
        return p.outbox.enqueue(m, {
          priority: o.priority ?? 1,
          idempotencyKey: o.idempotencyKey,
          ...(o.notBefore ? { notBefore: o.notBefore } : {}),
          ...(o.deadline ? { deadline: o.deadline } : {}),
          ...(o.cleared ? { cleared: o.cleared } : {}),
          ...(o.reader ? { reader: o.reader } : {}),
          ...(o.draft || (def.onRequest === true && !asked) ? { forceDraft: true } : asked ? { asked: true } : {}),
          feature: id,
          correlationId: currentCorrelationId() ?? newCorrelationId(),
        });
      },
      react: (ref, emoji, o) =>
        p.outbox.enqueue(
          { threadId: ref.threadId, threadKind: ref.threadKind },
          {
            priority: o.priority ?? 1,
            idempotencyKey: o.idempotencyKey,
            feature: id,
            correlationId: currentCorrelationId() ?? newCorrelationId(),
            purpose: "reaction",
            reaction: { ref, emoji },
          },
        ),
      media: p.media,
      broadcast: { create: (b) => p.broadcasts.create({ ...b, feature: id }) },
      db: guardDb(p.db, { owned, packPrefix: `p_${pack.id.replace(/-/g, "_")}_`.toLowerCase() }),
      ai: p.ai,
      ask: this.modalAsk(id),
      directory: p.directory,
      guide: (r, o) =>
        buildGuide({
          allowed: p.commands.summaries(r), info: (x) => p.commands.info(x), intent: (x) => p.intents.info(x), ...standing(r),
          ...(o?.topic ? { topic: o.topic } : {}), ...(o?.self ? { self: o.self } : {}), templatesDir: join(p.assetsRoot, "templates"),
        }),
      duties: (r, about) => {
        // What only the management reads is told to the management, where nobody else reads along.
        const { rank, place } = standing(r);
        const inside = (rank === "admin" || rank === "bql") && (place === "dm" || place === "control" || place === "test");
        const on = pack.features.flatMap(({ id, title, description, managementOnly }) =>
          description !== undefined && this.loaded.includes(id) && (inside || managementOnly !== true) && ["confirm", "auto"].includes(p.modes.get(id)) ? [{ id, title, description }] : []);
        return about === undefined ? on : nearest(on, (f) => `${f.title.vi} ${f.description.vi}`, [about], DUTIES);
      },
      schedule,
      settings: { get: <T,>(classId?: string) => p.settings.effective<T>(id, classId) },
      log,
      audit: {
        record: (e) =>
          audit.write({
            id: randomUUID(),
            at: p.clock.now(),
            correlationId: currentCorrelationId() ?? newCorrelationId(),
            actor: `feature:${id}`,
            action: e.action,
            args: e.args ?? null,
            status: e.status,
            ...(e.result !== undefined ? { result: e.result } : {}),
            reason: e.reason,
          }),
      },
      clock: p.clock,
      templates: {
        render(name, data, lang = "vi") {
          const source = byName.get(`${lang}/${name}`) ?? (lang === "en" ? byName.get(`vi/${name}`) : undefined);
          if (source === undefined) throw new TemplateError(`Template "${lang}/${name}" of feature "${id}" does not exist`);
          return renderTemplate(source, data, byName.has(`${lang}/${name}`) ? lang : "vi");
        },
        both(name, data) {
          const vi = this.render(name, data, "vi");
          const enSource = byName.get(`en/${name}`);
          return { vi, en: enSource !== undefined ? renderTemplate(enSource, data, "en") : vi };
        },
      },
      pack: services,
    };
  }
}

type SelfTestFeature = {
  id: string;
  loaded: boolean;
  reasonVi?: string;
  templates: { lang: string; name: string; ok: boolean; errorVi?: string }[];
  selfTest: "passed" | "failed" | "none";
  errorVi?: string;
};
export type SelfTestReport = { ok: boolean; features: SelfTestFeature[]; pack: { selfTest: "passed" | "failed" | "none"; errorVi?: string } };

type SelfTestOptions = {
  clock: Clock;
  log: PlatformLog;
  ai: AiClient;
  assetsRoot: string;
  /** Default: every feature of the pack. */
  enabled?: string[];
  ask?: AskPort;
  schedule?: SchedulePort;
};

type OfflinePlatformOptions = {
  clock: Clock;
  log: PlatformLog;
  ai: AiClient;
  assetsRoot: string;
  ask?: AskPort;
  schedule?: SchedulePort;
};

/**
 * A platform on `db` that can load features but sends and schedules nothing (self-test, migrate, listing). The
 * caller has migrated the core schema. Registers the outbox and command settings and stores nothing: it often runs on a
 * machine's real database (migrate, self-test), so it must never leave an override behind.
 */
export function offlinePlatform(db: Db, o: OfflinePlatformOptions): Platform {
  const clock = o.clock;
  const settings = new SettingsRegistry(db, { now: () => clock.now(), logger: o.log });
  registerOutboxSettings(settings);
  registerCommandSettings(settings);
  const directory = new Directory(db, clock);
  const modes = new ModeRegistry(db, { clock, directory });
  const outbox = new Outbox(db, { clock, settings, modeOf: (f) => modes.get(f) });
  const events = new EventBus<Record<string, any>>(o.log); // eslint-disable-line @typescript-eslint/no-explicit-any
  const ask: AskPort = o.ask ?? { openApproval: () => ({ id: "self-test", code: "#T0" }), isApproved: () => false };
  return {
    db, clock, log: o.log, settings, events, directory, outbox,
    broadcasts: new Broadcasts(db, { outbox, clock, settings, random: Math.random }),
    drafts: new Drafts(db, { directory }),
    commands: new CommandBus({ db, clock, directory, modes, outbox, events: events as never, ask, log: o.log as never }),
    modes,
    intents: new ActionNames(),
    ai: o.ai,
    ask,
    schedule: o.schedule ?? { once: () => {}, cancel: () => {}, registerHandler: () => {} },
    archive: new Archive(db, clock),
    // Offline: no groups, no secrets, no network.
    channel: { listGroups: () => Promise.resolve([]), groupMembers: () => Promise.resolve([]), status: () => ({ connected: false }) },
    media: { get: () => Promise.reject(new MediaError("offline", "No channel here: nothing is downloaded")) },
    pinned: () => ({}),
    admins: () => [],
    sendHold: { reason: () => undefined, lift: () => false },
    alerts: { since: () => [] },
    health: () => ({ phase: "offline", version: "offline", dryRun: false, channel: { connected: false }, queue: { queued: 0, drafts: 0 } }),
    secrets: { get: () => Promise.resolve(undefined) },
    fetch: () => Promise.reject(new Error("offline")),
    assetsRoot: o.assetsRoot,
  };
}

/**
 * Loads the pack's features into a throwaway in-memory database (the live database is never touched), renders every
 * template with its sample, runs each feature's own `selfTest`, then the pack's.
 */
export async function selfTest(pack: PackDef<unknown>, o: SelfTestOptions): Promise<SelfTestReport> {
  const db = openDatabase(":memory:");
  try {
    migrate(db, coreMigrations({ assetsRoot: o.assetsRoot }), { clock: o.clock, ownerOrder: ["core"] });
    const platform = offlinePlatform(db, o);
    const host = new PluginHost(platform);
    const enabled = o.enabled ?? pack.features.map((f) => f.id);
    const load = host.load(pack, enabled);
    const features: SelfTestFeature[] = [];
    for (const id of enabled) {
      const failure = load.failed.find((f) => f.id === id);
      if (failure || !load.loaded.includes(id)) {
        features.push({ id, loaded: false, reasonVi: failure?.reasonVi ?? "Không tìm thấy tính năng.", templates: [], selfTest: "none" });
        continue;
      }
      const entry: SelfTestFeature = { id, loaded: true, templates: [], selfTest: "none" };
      // Every language renders the same (shared) sample.
      for (const t of host.templatesOf(id)) {
        try {
          renderTemplate(t.source, t.sample, t.lang === "en" ? "en" : "vi");
          entry.templates.push({ lang: t.lang, name: t.name, ok: true });
        } catch (e) {
          entry.templates.push({ lang: t.lang, name: t.name, ok: false, errorVi: `Mẫu "${t.lang}/${t.name}" không hiển thị được với dữ liệu mẫu: ${msgOf(e)}` });
        }
      }
      const test = pack.features.find((f) => f.id === id)?.selfTest;
      if (test) {
        try {
          await test(host.ctxOf(id)!);
          entry.selfTest = "passed";
        } catch (e) {
          entry.selfTest = "failed";
          entry.errorVi = `Tự kiểm tra thất bại: ${msgOf(e)}`;
        }
      }
      features.push(entry);
    }
    let packCheck: SelfTestReport["pack"] = { selfTest: "none" };
    if (pack.selfTest) {
      try {
        await pack.selfTest();
        packCheck = { selfTest: "passed" };
      } catch (e) {
        packCheck = { selfTest: "failed", errorVi: `Tự kiểm tra của gói ${pack.id} thất bại: ${msgOf(e)}` };
      }
    }
    const ok = packCheck.selfTest !== "failed" && features.every((f) => f.loaded && f.selfTest !== "failed" && f.templates.every((t) => t.ok));
    return { ok, features, pack: packCheck };
  } finally {
    db.close();
  }
}
