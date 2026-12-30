import { randomUUID } from "node:crypto";
import { copyFile, mkdir, readdir, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { extname, isAbsolute, join, relative } from "node:path";
import { z } from "zod";
import { currentCorrelationId, vnParts, type AiAnswer, type AiCallOpts, type AiClient, type AiInput, type AlertEvent, type Clock, type Db, type SettingsRegistry, type Tier } from "@linglot/core";
import { Breaker } from "./breaker.js";
import { AiBudgetError, AiSchemaError, AiUnavailableError } from "./errors.js";
import { Ledger } from "./ledger.js";
import { type Finding, findings, recentCalls, SLOW_MS } from "./odd.js";
import { createPrompts, type Prompts } from "./prompts.js";
import { accountOf, apiOf, complete, listModels, type Completion, ProviderError, type Image, type Turn } from "./providers.js";
import type { AiSettings, ProviderConfig } from "./settings.js";
import { providersForTier, providerState, type ProviderState } from "./tiers.js";

type AiGatewayDeps = {
  db: Db;
  clock: Clock;
  settings: SettingsRegistry;
  getSecret: (name: string) => Promise<string | undefined>;
  fetchImpl?: typeof fetch;
  log: { warn(obj: Record<string, unknown>, msg?: string): void };
  events: { emit(key: "alert.raised", event: AlertEvent): Promise<void> };
  /** Folder with `<id>.v<N>.md` prompt files. */
  promptsRoot: string;
  /** Image paths must resolve to a file inside this folder. */
  mediaRoot: string;
  /** Waits; a test does not. */
  pause?: (ms: number) => Promise<void>;
  /** `SECOND_AFTER_MS`; a test takes less. */
  secondAfterMs?: number;
};

type ProviderStatus = {
  name: string;
  model: string;
  tiers: Tier[];
  state: ProviderState;
  /** "default" when the provider has no price of its own and `ai.defaultPrice` is used. */
  price: "set" | "default";
};

export interface AiGateway extends AiClient {
  status(): Promise<ProviderStatus[]>;
  /** Cheap health check: lists the models of the first ready provider. */
  probe(): Promise<{ ok: boolean; detail: string }>;
  models(provider: string): Promise<string[]>;
  readonly prompts: Prompts;
}

const IMAGE_TYPES: Record<string, string> = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp", ".gif": "image/gif" };

/** Reads an image from inside `mediaRoot` (symlinks resolved), up to `maxBytes`. Data URLs pass through. */
async function loadImage(path: string, mediaRoot: string, maxBytes: number): Promise<Image> {
  const data = /^data:([^;,]+);base64,(.*)$/s.exec(path);
  if (data) return { mime: data[1]!, base64: data[2]! };
  if (path.startsWith("\\\\") || path.startsWith("//")) throw new Error("Image path must not be a network path");
  const mime = IMAGE_TYPES[extname(path).toLowerCase()];
  if (!mime) throw new Error(`Unsupported image type "${extname(path)}"`);
  const [root, real] = await Promise.all([realpath(mediaRoot), realpath(path)]);
  const rel = relative(root, real);
  if (rel === "" || rel.startsWith("..") || isAbsolute(rel)) throw new Error("Image is outside the media folder");
  if ((await stat(real)).size > maxBytes) throw new Error(`Image is larger than ${maxBytes} bytes`);
  return { mime, base64: (await readFile(real)).toString("base64") };
}

/** Parses a model's JSON answer, tolerating a Markdown fence or text around the JSON. */
function parseJson(text: string): unknown {
  const t = text.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(t);
  const body = fenced ? fenced[1]! : t;
  try {
    return JSON.parse(body);
  } catch (first) {
    const start = body.search(/[{[]/);
    const end = Math.max(body.lastIndexOf("}"), body.lastIndexOf("]"));
    if (start === -1 || end <= start) throw first;
    return JSON.parse(body.slice(start, end + 1));
  }
}

const describe = (e: unknown): string => (e instanceof Error ? e.message : String(e));
/** Errors that have nothing to do with what was asked: refused, gone, busy, not reached. An answer that is none, "timed out" and a 400 or 500 may be about that one question or picture. */
const AWAY = /HTTP (?:401|402|403|404|429|502|503|504)\b|circuit breaker open|: error (?!empty answer|answer cut off|unusable call|timed out)/u;
/** A tool call written into the answer instead of made: "<tool_call>…", or a tool's own name as a tag. Nobody may read that, so it is no answer. */
const WRITTEN_CALL = /<\/?(?:\w+_\w+|function|invoke|parameter)\b|<｜/iu;
/** An account that must be paid, a key that is refused, a model that is no longer there: only a person can help. */
const NEEDS_A_PERSON = [401, 402, 403, 404];

/** A form of answer as JSON Schema. */
type Form = { properties?: Record<string, Form>; required?: string[]; items?: Form; anyOf?: Form[]; type?: unknown; [rule: string]: unknown };

/** An account has to stay silent this long before a person hears of it: one bad minute is not worth a message. */
const SILENT_MS = 60_000;

/** A model that is only busy (429) is asked again after this long when nobody else does its work, or does it less well: a moment later it mostly answers. */
const BUSY_PAUSE_MS = 8_000;

/** Where nobody waits, a free model's turn is waited for so long at most. A person gets the paid one's answer at once. */
const FREE_PATIENCE_MS = 120_000;
type Free = NonNullable<ProviderConfig["free"]>;
/** Free, or asked only some questions: it stands before the model that usually does the work. */
const standsBefore = (p: ProviderConfig): boolean => p.free !== undefined || p.only !== undefined;
/** When the day of `now` began in a time zone. */
function dayBegan(now: Date, timeZone: string): Date {
  const [h, m, s] = new Intl.DateTimeFormat("en-GB", { timeZone, hourCycle: "h23", hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(now).split(":").map(Number) as [number, number, number];
  return new Date(now.getTime() - ((h * 60 + m) * 60 + s) * 1000 - now.getMilliseconds());
}

/** People wait for what the writer says. Its usual model takes three seconds, 99 of 100 answers are there within seven, and a broken line shows only after fifteen. */
const SECOND_AFTER_MS = 8_000;

/** What each kind of work is to a person who reads an alert. */
const WORK: Record<Tier, { vi: string; en: string }> = { fast: { vi: "kiểm tra nhanh", en: "quick checks" }, writer: { vi: "nói chuyện", en: "talk" }, look: { vi: "xem ảnh", en: "looking at pictures" }, vision: { vi: "chấm bài", en: "marking" } };

/** The words about one finding; `now` to say the day of a time that is not today's. */
function oddText(f: Finding, name: string, tier: Tier, now: Date): Pick<AlertEvent, "titleVi" | "detailVi" | "titleEn" | "detailEn"> {
  const vi = `AI “${name}” (${WORK[tier].vi})`;
  const en = `The AI “${name}” (${WORK[tier].en})`;
  const [backVi, backEn] = ["Không phải làm gì, nó chạy lại là Vinh tự quay về.", "Nothing to do: it is used again as soon as it works."];
  if (f.kind === "dear")
    return {
      titleVi: `${vi} đang đắt lên`, detailVi: `Một ngày qua, 100 lần gọi từ ${f.was.toFixed(3)} lên ${f.is.toFixed(3)} USD. Không phải làm gì, Vinh vẫn chạy như thường.`,
      titleEn: `${en} has become dearer`, detailEn: `Over the last day 100 calls went from ${f.was.toFixed(3)} to ${f.is.toFixed(3)} USD. Nothing to do: it goes on working as before.`,
    };
  if (f.kind === "odd")
    return {
      titleVi: `${vi} đang trục trặc`,
      detailVi: `${f.bad} trong ${f.of} lần gần nhất bị lỗi, trả lời trống hoặc quá chậm. ${f.cover ? `“${f.cover.name}” đã làm thay ${f.cover.times} lần. ` : ""}${backVi}`,
      titleEn: `${en} is acting strangely`,
      detailEn: `${f.bad} of its last ${f.of} answers failed, were empty or far too slow. ${f.cover ? `“${f.cover.name}” has answered in its place ${f.cover.times} times. ` : ""}${backEn}`,
    };
  const since = vnParts(new Date(f.since));
  const pad = (n: number): string => String(n).padStart(2, "0");
  const time = `${pad(since.hh)}:${pad(since.mm)}`;
  const day = since.d === vnParts(now).d ? "" : `${pad(since.d)}/${pad(since.m)}`;
  return {
    titleVi: `${vi} không trả lời từ ${time}${day && ` ngày ${day}`}`,
    detailVi: `${f.cover ? `“${f.cover.name}” đang làm thay, ${f.cover.times} lần rồi.` : "Chưa có ai làm thay, việc này phải chờ."} ${backVi}`,
    titleEn: `${en} has not answered since ${time}${day && ` on ${day}`}`,
    detailEn: `${f.cover ? `“${f.cover.name}” is doing its work, ${f.cover.times} times so far.` : "Nobody does its work, so that work waits."} ${backEn}`,
  };
}

/** Tokens a model that cannot answer without thinking may spend on it. */
const THINKS_ANYWAY = 1024;

export function createAiGateway(deps: AiGatewayDeps): AiGateway {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const pause = deps.pause ?? ((ms: number) => new Promise<void>((done) => void setTimeout(done, ms)));
  const breaker = new Breaker(deps.clock);
  const ledger = new Ledger(deps.db, deps.clock);
  const prompts = createPrompts(deps.promptsRoot);
  const cfg = (): AiSettings => deps.settings.effective<AiSettings>("ai");

  /** Keys read lately. On Windows each reading starts a program that unlocks the key, which on a busy computer takes too long. */
  const keys = new Map<string, { value: string; at: number }>();
  const KEY_FRESH_MS = 10 * 60_000;
  /** Forms of answer a model turned out not to take (providers.ts): found out once, not with every call. */
  const notTaken = new Set<string>();

  async function secret(name: string): Promise<string | undefined> {
    if (name === "") return undefined;
    const had = keys.get(name);
    const now = deps.clock.now().getTime();
    if (had && now - had.at < KEY_FRESH_MS) return had.value;
    try {
      const value = (await deps.getSecret(name)) || undefined;
      if (value !== undefined) keys.set(name, { value, at: now });
      else keys.delete(name);
      return value;
    } catch (e) {
      deps.log.warn({ secret: name, err: e }, "Could not read an AI key");
      // The one that worked before is better than none.
      return had?.value;
    }
  }

  /** The calling feature's share of the month, when `ai.featureMonthlyUsd` gives it one. */
  const shareOf = (s: AiSettings, feature: string): number | undefined => (Object.hasOwn(s.featureMonthlyUsd, feature) ? s.featureMonthlyUsd[feature] : undefined);

  /** The month cap and a feature's share hold for every call; an essential call passes only the day cap, and background work has half of it. */
  function assertBudget(s: AiSettings, o: AiCallOpts): void {
    const { day, month } = ledger.periods();
    const monthSpent = ledger.spentSince(month.since);
    if (monthSpent >= s.monthlyUsd) throw new AiBudgetError("month", monthSpent, s.monthlyUsd);
    const share = shareOf(s, o.feature);
    if (share !== undefined) {
      const featureSpent = ledger.spentSince(month.since, o.feature);
      if (featureSpent >= share) throw new AiBudgetError("feature", featureSpent, share, o.feature);
    }
    if (o.essential === true) return;
    const daySpent = ledger.spentSince(day.since);
    const cap = o.background === true ? s.dailyUsd / 2 : s.dailyUsd;
    if (daySpent >= cap) throw new AiBudgetError("day", daySpent, cap);
  }

  async function warnAt80(s: AiSettings, feature: string): Promise<void> {
    const { day, month } = ledger.periods();
    const checks = [
      { period: day.key, alertKey: "ai-budget-80", spent: ledger.spentSince(day.since), cap: s.dailyUsd, vi: "Chi phí AI hôm nay", en: "AI spending today" },
      { period: month.key, alertKey: "ai-budget-80", spent: ledger.spentSince(month.since), cap: s.monthlyUsd, vi: "Chi phí AI tháng này", en: "AI spending this month" },
    ];
    const share = shareOf(s, feature);
    if (share !== undefined) {
      checks.push({
        period: `feature:${feature}:${month.key}`, alertKey: `ai-budget-80:${feature}`, spent: ledger.spentSince(month.since, feature), cap: share,
        vi: `Chi phí AI tháng này của tính năng “${feature}”`, en: `AI spending this month by the feature “${feature}”`,
      });
    }
    for (const c of checks) {
      if (c.spent < 0.8 * c.cap || ledger.alertRaised(c.period)) continue;
      await deps.events.emit("alert.raised", {
        level: "warn",
        key: c.alertKey,
        titleVi: "Chi phí AI sắp chạm giới hạn",
        detailVi: `${c.vi} đã dùng ${c.spent.toFixed(2)} trong ${c.cap.toFixed(2)} USD (từ 80%).`,
        titleEn: "AI spending is close to its limit",
        detailEn: `${c.en} is ${c.spent.toFixed(2)} of ${c.cap.toFixed(2)} USD (80% or more).`,
      });
      ledger.markAlertRaised(c.period);
    }
  }

  /** A failing alert must never cost the caller a paid answer. */
  async function warnSafely(s: AiSettings, feature: string): Promise<void> {
    try {
      await warnAt80(s, feature);
    } catch (e) {
      deps.log.warn({ err: e }, "Could not raise the AI budget warning");
    }
  }

  /**
   * An account is refused (not paid, or a bad key) or a model is gone: nothing gets better by itself, so a person hears it at once, once a
   * day. `by`: the one that answered instead. As long as anybody is left to ask, he goes on with that and it can wait for the morning.
   */
  async function warnRefused(refused: readonly { p: ProviderConfig; status: number }[], tier: Tier, by?: ProviderConfig): Promise<void> {
    const [first] = refused;
    if (first === undefined) return;
    const { p, status } = first;
    const nameOf = (x: ProviderConfig, s: number): string => (s === 404 ? x.name : accountOf(x));
    const who = nameOf(p, status);
    let goesOn = by !== undefined;
    for (const x of cfg().providers) goesOn ||= !refused.some((r) => nameOf(r.p, r.status) === nameOf(x, r.status)) && providerState(x, (await secret(x.keyName)) !== undefined, breaker.isOpen(x.name)) === "ready";
    const period = `refused:${goesOn ? `${who}:` : ""}${status}:${ledger.periods().day.key}`;
    if (ledger.alertRaised(period)) return;
    const [key, titleVi, titleEn, doVi, doEn] =
      status === 402 ? ["ai-unpaid", `Tài khoản AI “${who}” cần thanh toán`, `The AI account “${who}” needs a payment`, "Kiểm tra phần thanh toán của tài khoản AI.", "Check the billing of the AI account."]
      : status === 404 ? ["ai-gone", `AI “${who}” không còn dùng được`, `The AI “${who}” is no longer there`, `Cần chọn mô hình khác thay cho ${p.model}.`, `Another model has to take the place of ${p.model}.`]
      : ["ai-refused", `Khoá AI “${who}” bị từ chối`, `The AI key “${who}” is refused`, "Kiểm tra khoá AI trong mục Cài đặt.", "Check the AI key under Settings."];
    const now = by !== undefined ? { vi: `Vinh đang chạy bằng “${nameOf(by, status)}”`, en: `and Vinh runs on “${nameOf(by, status)}”` }
      : goesOn && tier === "vision" ? { vi: "nên Vinh chưa chấm bài được", en: "so Vinh cannot mark work" }
      : { vi: "nên Vinh chưa trả lời hay đọc ảnh được", en: "so Vinh cannot answer or read pictures" };
    try {
      await deps.events.emit("alert.raised", {
        level: goesOn ? "warn" : "critical", key: `${key}${goesOn ? `:${who}` : ""}`,
        titleVi, detailVi: `Nhà cung cấp AI từ chối mọi yêu cầu (HTTP ${status}), ${now.vi}. ${doVi}`,
        titleEn, detailEn: `The AI provider refuses every request (HTTP ${status}), ${now.en}. ${doEn}`,
      });
      ledger.markAlertRaised(period);
    } catch (e) {
      deps.log.warn({ err: e }, "Could not raise the alert about the refused AI account");
    }
  }

  /** An alert said once a Vietnam day for `what`. True when it has been said today, now or before; a failure costs the caller nothing. */
  async function sayOnce(what: string, e: AlertEvent): Promise<boolean> {
    const period = `${what}:${ledger.periods().day.key}`;
    if (ledger.alertRaised(period)) return true;
    try {
      await deps.events.emit("alert.raised", e);
      ledger.markAlertRaised(period);
      return true;
    } catch (err) {
      deps.log.warn({ err }, "Could not raise the alert about an AI that does not work");
      return false;
    }
  }

  /** What gives no answer: an account by its name, every one of them (`all`), or the one that marks (`marking`): since when, and whether that was said. */
  const silent = new Map<string, { since: number; told: boolean }>();

  /**
   * Nobody of the account that usually does this work (`usual`) answers, whatever was asked: a dearer one does it (`by`), or nobody. Said once
   * a day when it is still so a minute later, and once that it is over. Any answer of the account shows that it is there; one of its models
   * that is down is told by `noteOdd`. An account that must be paid has its own message (`warnRefused`).
   */
  async function noteSilence(usual: ProviderConfig, errors: readonly string[], tier: Tier, by?: ProviderConfig): Promise<void> {
    const who = accountOf(usual);
    const day = ledger.periods().day.key;
    /** It answers: forgotten. True when its silence was told. */
    const over = (what: string): boolean => {
      const told = silent.get(what)?.told === true;
      silent.delete(what);
      return told;
    };
    if (by !== undefined) {
      const answers = accountOf(by);
      if ([...(answers === who ? [who] : []), "all"].filter(over).length > 0)
        await sayOnce(`back:${answers}`, { level: "info", key: `ai-back:${answers}`, titleVi: `AI “${answers}” chạy lại rồi`, detailVi: "Vinh chạy tiếp bằng tài khoản đó.", titleEn: `The AI account “${answers}” answers again`, detailEn: "Vinh goes on with it." });
      if (tier === "vision" && over("marking"))
        await sayOnce("back:marking", { level: "info", key: "ai-back:marking", titleVi: `AI chấm bài “${by.name}” chạy lại rồi`, detailVi: "Vinh chấm tiếp các bài đang chờ.", titleEn: `The AI that marks, “${by.name}”, answers again`, detailEn: "Vinh goes on with the work that waited." });
      if (answers === who) return;
    }
    if (!errors.every((e) => AWAY.test(e))) return;
    const what = by !== undefined ? who : tier === "vision" ? "marking" : "all";
    const was = silent.get(what) ?? { since: deps.clock.now().getTime(), told: false };
    silent.set(what, was);
    if (was.told || deps.clock.now().getTime() - was.since < SILENT_MS || [`${who}:`, ""].some((x) => ledger.alertRaised(`refused:${x}402:${day}`))) return;
    // That marking waits was said with the account.
    if (what === "marking" && silent.get(who)?.told === true) return;
    was.told = true;
    const status = /HTTP \d{3}/u.exec(errors.join("\n"))?.[0];
    const [vi, en] = [`không trả lời (${status ?? "không kết nối được"})`, `does not answer (${status ?? "no connection"})`];
    if (by !== undefined)
      await sayOnce(`silent:${who}`, {
        level: "warn", key: `ai-away:${who}`, titleVi: `AI “${who}” ${vi}, Vinh đang chạy bằng “${accountOf(by)}”`, detailVi: "Tài khoản dự phòng đắt hơn. Bên kia chạy lại là Vinh tự quay về.",
        titleEn: `The AI account “${who}” ${en}, Vinh runs on “${accountOf(by)}”`, detailEn: "The reserve is dearer. Vinh goes back by itself once the other answers.",
      });
    else if (what === "marking")
      await sayOnce("silent:marking", {
        level: "warn", key: "ai-away:marking", titleVi: `AI chấm bài “${usual.name}” ${vi}`, detailVi: "Bài gửi lên phải chờ, có lại là Vinh tự chấm tiếp.",
        titleEn: `The AI that marks, “${usual.name}”, ${en}`, detailEn: "Work sent in waits; Vinh goes on marking once it answers.",
      });
    else
      await sayOnce("silent:all", {
        level: "critical", key: "ai-away", titleVi: `Không AI nào trả lời (${status ?? "không kết nối được"})`, detailVi: "Vinh chưa trả lời tin hay đọc ảnh được, có lại là tự chạy tiếp.",
        titleEn: `No AI answers (${status ?? "no connection"})`, detailEn: "Vinh cannot answer or read pictures, and goes on by itself once one does.",
      });
  }

  /** The models told as down and not yet heard from again, with their providers' names. */
  const gone = new Map<string, string>();
  /** When the calls of each kind of work were last looked through. */
  const lookedAt = new Map<Tier, number>();

  /**
   * The model that usually does this work (`usual`) is down, odd or dear, whoever covers for it (odd.ts): looked for once a minute, at
   * once after a bad call of its own (`bad`). That one told as down answers again (`by`) is said too.
   */
  async function noteOdd(usual: ProviderConfig, tier: Tier, bad: boolean, by?: ProviderConfig): Promise<void> {
    try {
      const now = deps.clock.now();
      const back = by && gone.get(by.model);
      if (by !== undefined && back !== undefined) {
        gone.delete(by.model);
        await sayOnce(`odd:back:${by.model}`, { level: "info", key: `ai-back:${back}`, titleVi: `AI “${back}” (${WORK[tier].vi}) chạy lại rồi`, detailVi: "Vinh quay về dùng nó.", titleEn: `The AI “${back}” (${WORK[tier].en}) answers again`, detailEn: "It is used again." });
      }
      if (!bad && now.getTime() - (lookedAt.get(tier) ?? 0) < 60_000) return;
      lookedAt.set(tier, now.getTime());
      const s = cfg();
      // What one that is asked only some questions answered in its place says nothing about it.
      const calls = recentCalls(deps.db, tier, now.getTime()).filter((c) => !s.providers.some((x) => standsBefore(x) && x.name === c.provider));
      for (const f of findings(calls, usual.model, now.getTime(), (i, o) => cost(s, usual, i, o))) {
        if (f.kind === "down" && accountTold(usual, tier)) continue;
        const said = await sayOnce(`odd:${f.kind}:${usual.model}`, { level: "warn", key: `ai-odd:${usual.name}`, ...oddText(f, usual.name, tier, now) });
        if (said && f.kind === "down") gone.set(usual.model, usual.name);
      }
    } catch (err) {
      deps.log.warn({ err }, "Could not look for an AI model that is down or odd");
    }
  }

  /** The account's silence or its refusal was told: that one of its models is down would say the same again. */
  function accountTold(p: ProviderConfig, tier: Tier): boolean {
    const who = accountOf(p);
    const day = ledger.periods().day.key;
    if ([who, "all", ...(tier === "vision" ? ["marking"] : [])].some((w) => silent.get(w)?.told === true)) return true;
    return [`${who}:`, `${p.name}:`, ""].some((x) => NEEDS_A_PERSON.some((status) => ledger.alertRaised(`refused:${x}${status}:${day}`)));
  }

  /** How hard it thinks when nobody says: `reasoning_effort` in its settings, or OpenRouter's `reasoning.effort`; undefined for one that cannot be told. */
  const ownEffort = (p: ProviderConfig): unknown => p.extra.reasoning_effort ?? (p.extra.reasoning as { effort?: unknown } | undefined)?.effort;
  /** "none" goes only to a model set up with it: the others refuse the whole call, so they get their own least ("low"). */
  const effortFor = (p: ProviderConfig, effort: AiCallOpts["effort"]): AiCallOpts["effort"] => (effort === "none" && ownEffort(p) !== "none" ? "low" : effort);
  /** The provider asked to think as hard as this call needs, when it is one that can be told. */
  const thinking = (p: ProviderConfig, asked: AiCallOpts["effort"]): ProviderConfig => {
    if (asked === undefined || ownEffort(p) === undefined) return p;
    const effort = effortFor(p, asked);
    return { ...p, extra: { ...p.extra, ...(p.extra.reasoning_effort !== undefined ? { reasoning_effort: effort } : { reasoning: { ...(p.extra.reasoning as object), effort } }) } };
  };
  /** A small answer asked for without thinking needs room for the little a model thinks all the same. */
  const roomFor = (p: ProviderConfig, o: AiCallOpts, max: number): number => (o.effort !== effortFor(p, o.effort) ? max + THINKS_ANYWAY : max);

  const cost = (s: AiSettings, p: ProviderConfig, i: number, o: number): number => {
    const price = p.price ?? s.defaultPrice;
    return (i * price.inputPerM + o * price.outputPerM) / 1e6;
  };

  /** Whether one of these has its key. */
  async function anyReady(list: readonly ProviderConfig[]): Promise<boolean> {
    for (const p of list) if (p.keyName === "" || (await secret(p.keyName)) !== undefined) return true;
    return false;
  }

  /** When the next call may go to an account's free models, or to a model its account counts by itself. */
  const turns = new Map<string, number>();
  /** The models an account that counts each by itself has refused: used up for the day that began then. */
  const usedUp = new Map<string, number>();
  const dayOf = (free: Free): Date => dayBegan(deps.clock.now(), free.perModel === true ? "America/Los_Angeles" : "UTC");
  /**
   * Takes one of the day's calls, counted with those it refused, and says how long to wait for its turn (ms): the exercises of a page come in the same
   * second, and a free model refuses most of such a burst (7 of 8 on 30/12/2026) but few that come one after another. Undefined when none is left, or
   * when its turn is further off than `patience`.
   */
  function takeFree(s: AiSettings, p: ProviderConfig, free: Free, patience: number): number | undefined {
    const now = deps.clock.now().getTime(), day = dayOf(free), counted = free.perModel === true ? p.name : p.keyName;
    const names = free.perModel === true ? [p.name] : s.providers.filter((x) => x.free !== undefined && x.keyName === p.keyName).map((x) => x.name);
    const at = Math.max(now, turns.get(counted) ?? 0);
    if (at - now > patience || usedUp.get(p.name) === day.getTime() || ledger.callsSince(day, names) >= free.perDay) return undefined;
    turns.set(counted, at + 60_000 / free.perMinute);
    return at - now;
  }

  /** Tries the providers of the tier in order. Returns the first non-empty answer. */
  async function run(system: string, turns: Turn[], o: AiCallOpts, prompt: { id: string; version: number }, json?: { room: number; schema?: object; onCut: () => void }, agent?: Pick<Parameters<AiClient["converse"]>[0], "tools" | "steps" | "mustCall">): Promise<Completion & { api: string }> {
    const s = cfg();
    assertBudget(s, o);
    const left = [...providersForTier(s.providers, o.tier)];
    let again: ProviderConfig | undefined;
    const errors: string[] = [];
    const refused: { p: ProviderConfig; status: number }[] = [];
    let tried = 0;
    /** The first paid one that has its key: the alarms are about that one. */
    let usual: ProviderConfig | undefined;
    let freeAgain = false;
    /** Nobody waits for it: a free model is waited for, and asked once more when it refuses. */
    const patient = o.background === true || o.tier === "vision" || o.tier === "look";
    /** A try of the usual one failed or took long: its calls are looked through at once. */
    let usualBad = false;
    const inChars = system.length + turns.reduce((n, t) => n + t.text.length, 0) + (agent ? JSON.stringify([agent.tools, agent.steps.map((x) => ({ ...x, raw: undefined }))]).length : 0);
    const imageCount = turns.reduce((n, t) => n + (t.images?.length ?? 0), 0);
    type Done = Completion & { api: string };
    /** The next model that has its key and is not resting. */
    const nextOne = async (): Promise<{ p: ProviderConfig; key: string | undefined } | undefined> => {
      for (let p = left.shift(); p !== undefined; p = left.shift()) {
        const key = await secret(p.keyName);
        if (p.keyName !== "" && key === undefined) continue;
        if (p.only !== undefined && (o.exactPlaces === true || !p.only.includes(prompt.id))) continue;
        if (p.free !== undefined) {
          const wait = breaker.isOpen(p.name) ? undefined : takeFree(s, p, p.free, patient ? FREE_PATIENCE_MS : 0);
          if (wait === undefined) continue;
          if (wait > 0) await pause(wait);
        }
        if (!standsBefore(p)) usual ??= p;
        if (p !== again && !breaker.tryAcquire(p.name)) {
          errors.push(`${p.name}: skipped, circuit breaker open`);
          continue;
        }
        tried++;
        return { p, key };
      }
      return undefined;
    };
    /** Asks one model. Undefined when it gave no answer, which is noted. */
    const ask = async ({ p, key }: { p: ProviderConfig; key: string | undefined }): Promise<Done | undefined> => {
      const row = { at: deps.clock.now(), feature: o.feature, tier: o.tier, provider: p.name, model: p.model, promptId: prompt.id, promptVersion: prompt.version };
      const took = (): number => deps.clock.now().getTime() - row.at.getTime();
      const correlationId = currentCorrelationId();
      const note = (error: string, said?: string): void => deps.log.warn({ provider: p.name, model: p.model, feature: o.feature, error, ...(said === undefined ? {} : { said }) }, "AI provider failed, trying the next one");
      try {
        const r = await complete(thinking(p, o.effort), key, system, turns, { ...s, ...agent, ...(json ? { json: true, ...(json.schema ? { schema: json.schema } : {}) } : {}), maxTokens: roomFor(p, o, (o.maxTokens ?? s.maxTokens) * (json?.room ?? 1)), timeoutMs: p.free?.timeoutMs ?? o.timeoutMs ?? s.timeoutMs }, fetchImpl, notTaken);
        const text = WRITTEN_CALL.test(r.text) ? "" : r.text.trim();
        const inputTokens = r.inputTokens ?? Math.ceil(inChars / 4) + imageCount * 1000;
        const outputTokens = r.outputTokens ?? Math.ceil((text.length + JSON.stringify(r.calls ?? "").length) / 4);
        const costUsd = r.costUsd ?? cost(s, p, inputTokens, outputTokens);
        const counted = { inputTokens, outputTokens, costUsd, ...(r.promptTokens !== undefined ? { promptTokens: r.promptTokens } : {}), ...(r.cachedTokens !== undefined ? { cachedTokens: r.cachedTokens } : {}), ms: took() };
        // Thought so long that no room was left for the answer: like one cut off halfway, a form is asked for again with more.
        const noRoom = r.cut === true && json !== undefined;
        // Words broken off halfway are no answer: the next model is asked. One such half was sent as it stood, and was his own thinking (28/12).
        const half = r.cut === true && json === undefined && text !== "";
        const unfit = r.garbled ? `unusable call of ${r.garbled.tool}` : r.calls?.length ? undefined : half ? "answer cut off" : !text && !noRoom ? "empty answer" : undefined;
        if (unfit !== undefined) {
          // The provider still charged for the tokens it used.
          const msg = new ProviderError(p.name, 0, unfit).message;
          errors.push(msg);
          usualBad ||= p === usual;
          breaker.recordFailure(p.name);
          ledger.record({ ...row, ...counted, ok: false, error: msg, ...(correlationId ? { correlationId } : {}) });
          note(msg, r.garbled?.said ?? r.said("reply"));
          return undefined;
        }
        breaker.recordSuccess(p.name);
        ledger.record({ ...row, ...counted, ok: true, ...(correlationId ? { correlationId } : {}) });
        await warnSafely(s, o.feature);
        await warnRefused(refused, o.tier, p);
        if (p === usual || errors.length > 0) await noteSilence(usual ?? p, errors, o.tier, p);
        if (usual !== undefined) await noteOdd(usual, o.tier, usualBad || (p === usual && counted.ms >= SLOW_MS), p);
        return { ...r, text, api: apiOf(p) };
      } catch (e) {
        const msg = describe(e);
        errors.push(msg);
        usualBad ||= p === usual;
        if (e instanceof ProviderError && NEEDS_A_PERSON.includes(e.status)) refused.push({ p, status: e.status });
        // Refused: the key may have been changed since it was read.
        if (e instanceof ProviderError && (e.status === 401 || e.status === 403)) keys.delete(p.keyName);
        const full = e instanceof ProviderError && e.status === 429;
        const busy = again === undefined && p.free === undefined && full && (o.tier === "vision" || !(await anyReady(left)));
        if (full && p.free?.perModel === true) usedUp.set(p.name, dayOf(p.free).getTime());
        if (full && p.free !== undefined) breaker.releaseTrial(p.name);
        else if (!busy) breaker.recordFailure(p.name);
        ledger.record({ ...row, inputTokens: 0, outputTokens: 0, costUsd: e instanceof ProviderError ? e.costUsd : 0, ms: took(), ok: false, error: msg.slice(0, 200), ...(correlationId ? { correlationId } : {}) });
        note(msg.slice(0, 200), e instanceof ProviderError ? e.said : undefined);
        if (busy) {
          again = p;
          await pause(BUSY_PAUSE_MS);
          left.unshift(p);
        } else if (full && p.free !== undefined && !freeAgain && patient) {
          // One whose day is used up is passed over there.
          freeAgain = true;
          left.unshift(p);
        }
      }
      return undefined;
    };
    /**
     * The writer's answer, or the next model's: when it has been silent for so long, that one is asked as well, and the first answer counts.
     * The other call comes to its end by itself, and what it cost is counted like any other.
     */
    const orTheNext = async (first: Promise<Done | undefined>): Promise<Done | undefined> => {
      let timer: NodeJS.Timeout | undefined;
      const silentYet = await Promise.race([first.then(() => false), new Promise<true>((over) => (timer = setTimeout(() => over(true), deps.secondAfterMs ?? SECOND_AFTER_MS)))]);
      clearTimeout(timer);
      const next = silentYet ? await nextOne() : undefined;
      if (next === undefined) return first;
      const second = ask(next);
      return Promise.race([first.then((r) => r ?? second), second.then((r) => r ?? first)]);
    };
    for (let one = await nextOne(); one !== undefined; one = await nextOne()) {
      const got = await (o.tier === "writer" ? orTheNext(ask(one)) : ask(one));
      if (got?.cut === true) json?.onCut();
      if (got !== undefined) return got;
    }
    if (tried === 0 && errors.length === 0) throw new AiUnavailableError(`No AI provider is ready for tier "${o.tier}". Check the keys and models in the AI settings.`);
    await warnRefused(refused, o.tier);
    if (usual !== undefined) {
      await noteSilence(usual, errors, o.tier);
      await noteOdd(usual, o.tier, usualBad);
    }
    throw Object.assign(new AiUnavailableError(`Every AI provider failed:\n  ${errors.join("\n  ")}`), { called: true, away: errors.every((e) => AWAY.test(e)) });
  }

  async function prepare(input: AiInput, o: AiCallOpts, extraSystem: string[]) {
    const prompt = prompts.get(o.prompt);
    const images = await Promise.all((input.images ?? []).map((i) => loadImage(i, deps.mediaRoot, cfg().maxImageBytes)));
    const system = [prompt.text, input.system, ...extraSystem].filter((x): x is string => !!x).join("\n\n");
    const text = input.text ?? "";
    const turns: Turn[] = [{ role: "user", text: text === "" && images.length === 0 ? "(empty)" : text, ...(images.length ? { images } : {}) }];
    return { prompt, system, turns };
  }

  /**
   * Keeps what was asked and what was said, the pictures too: another model is tried on real questions, not on invented ones, which hide what it
   * gets wrong. What families wrote is kept with it (Tri, 30/12). Under the media it goes with them, after 30 days at most, and is in no backup.
   * Marked pages are kept by the marking itself (`test-pages.ts`). One that cannot be written is one less: the answer is what counts.
   */
  async function keepSample(input: AiInput, o: AiCallOpts, answer: unknown): Promise<void> {
    const most = cfg().samples;
    if (most === 0 || o.tier === "vision") return;
    try {
      const dir = join(deps.mediaRoot, "ai-samples", o.prompt);
      await mkdir(dir, { recursive: true });
      const at = deps.clock.now().toISOString();
      const name = `${at.replace(/\D/gu, "")}-${randomUUID().slice(0, 4)}`;
      const images = (input.images ?? []).filter((p) => !p.startsWith("data:")).map((p, i) => [p, `${name}-${i + 1}${extname(p)}`] as const);
      for (const [from, to] of images) await copyFile(from, join(dir, to));
      await writeFile(join(dir, `${name}.json`), JSON.stringify({ at, tier: o.tier, prompt: o.prompt, system: input.system, text: input.text, images: images.map(([, to]) => to), answer }));
      const files = await readdir(dir);
      const old = files.filter((f) => f.endsWith(".json")).sort().slice(0, -most).map((f) => f.slice(0, -".json".length));
      for (const f of files) if (old.some((n) => f.startsWith(n))) await rm(join(dir, f), { force: true });
    } catch (e) {
      deps.log.warn({ prompt: o.prompt, error: describe(e) }, "a question to the AI not kept for tests");
    }
  }

  async function structured<T>(schema: z.ZodType<T>, input: AiInput, o: AiCallOpts, hint?: string): Promise<T> {
    const own = formOf(schema);
    const full = own && everyField(own);
    const { prompt, system, turns } = await prepare(input, o, [hint ?? formHint(full)]);
    const form = full === undefined || isOpen(full) ? undefined : (withoutLimits(full) as object);
    let lastError = "";
    let room = 1;
    let asked = turns;
    // One retry: told what was wrong (or given double room if cut off). No third attempt burning extra tokens.
    for (let attempt = 1; attempt <= 2; attempt++) {
      let cut = false;
      const { text: reply, said } = await run(system, asked, o, prompt, { room, ...(form ? { schema: form } : {}), onCut: () => (cut = true) });
      let hint: string;
      try {
        const parsed = schema.safeParse(withoutEmpty(own, parseJson(reply)));
        if (parsed.success) {
          await keepSample(input, o, parsed.data);
          return parsed.data;
        }
        lastError = parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ");
        hint = lastError;
      } catch (e) {
        // The parser's own message can quote the reply, so it goes only into the retry prompt.
        lastError = cut ? "the answer was cut off: it ran out of room" : "reply was not valid JSON";
        hint = `not valid JSON (${describe(e)})`;
      }
      deps.log.warn({ feature: o.feature, prompt: prompt.id, attempt, cut, chars: reply.length, problem: lastError.slice(0, 200), said: said("answer") }, "AI answer not usable");
      // Cut off: the same question again with twice the room, not the half answer to go on from.
      if (cut) room *= 2;
      asked = cut ? turns : [...turns, { role: "assistant", text: reply }, { role: "user", text: `Your previous answer was rejected: ${hint}. Reply again with the corrected JSON only.` }];
    }
    throw new AiSchemaError(o.feature, lastError);
  }

  /**
   * True when the form has a place for names nobody lists beforehand (the arguments of a tool). Held to such a form the model can only
   * leave that place empty: every tool was called with nothing. It is told the schema in words then, and any JSON is taken.
   */
  function isOpen(x: unknown): boolean {
    if (Array.isArray(x)) return x.some(isOpen);
    if (typeof x !== "object" || x === null) return false;
    const o = x as Record<string, unknown>;
    if (o.type === "object" && o.properties === undefined) return true;
    // `{}` says "anything".
    return Object.entries(o).some(([k, v]) => (k === "properties" ? Object.values(v as object).some((p) => isOpen(p) || Object.keys(p as object).length === 0) : k !== "additionalProperties" && isOpen(v)));
  }

  /**
   * The form without its limits (how long, how many, how much): Gemini refuses one with many of them ("too many states"), and they are
   * checked here anyway. What stays is what a long answer gets wrong: the names, the nesting, every bracket.
   */
  function withoutLimits(x: unknown): unknown {
    if (Array.isArray(x)) return x.map(withoutLimits);
    if (typeof x !== "object" || x === null) return x;
    const drop = new Set(["minLength", "maxLength", "minItems", "maxItems", "minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "pattern", "format", "default", "additionalProperties"]);
    // Under `properties` the keys are names people chose, not rules.
    return Object.fromEntries(Object.entries(x).flatMap(([k, v]) => (k === "properties" ? [[k, Object.fromEntries(Object.entries(v as object).map(([n, p]) => [n, withoutLimits(p)]))]] : drop.has(k) ? [] : [[k, withoutLimits(v)]])));
  }

  /** The schema as JSON Schema, or undefined for one that cannot be described (with transforms). */
  function formOf(schema: z.ZodType): Form | undefined {
    try {
      const form = z.toJSONSchema(schema, { io: "output" }) as Form;
      delete form.$schema;
      return form;
    } catch {
      return undefined;
    }
  }

  /**
   * Every field is asked for: one the form leaves open is one the model skips, first of all in front of one that must come. What was
   * optional may be `null` instead, and is taken out again (`withoutEmpty`) before the answer is checked.
   */
  function everyField(x: unknown): unknown {
    if (Array.isArray(x)) return x.map(everyField);
    if (typeof x !== "object" || x === null) return x;
    const { properties, required = [], ...rest } = x as Form;
    const out = Object.fromEntries(Object.entries(rest).map(([k, v]) => [k, everyField(v)]));
    if (properties === undefined) return out;
    const takesNull = (f: Form): boolean => [f.type].flat().includes("null") || f.anyOf?.some(takesNull) === true;
    const orNull = (f: Form): unknown => (takesNull(f) ? everyField(f) : { anyOf: [everyField(f), { type: "null" }] });
    return { ...out, properties: Object.fromEntries(Object.entries(properties).map(([k, f]) => [k, required.includes(k) ? everyField(f) : orNull(f)])), required: Object.keys(properties) };
  }

  function withoutEmpty(form: Form | undefined, v: unknown): unknown {
    if (form === undefined || typeof v !== "object" || v === null) return v;
    const f = [form, ...(form.anyOf ?? [])].find((x) => (Array.isArray(v) ? x.items : x.properties) !== undefined);
    if (Array.isArray(v)) return v.map((x) => withoutEmpty(f?.items, x));
    const optional = (k: string): boolean => f?.properties?.[k] !== undefined && f.required?.includes(k) !== true;
    return Object.fromEntries(Object.entries(v).filter(([k, x]) => x !== null || !optional(k)).map(([k, x]) => [k, withoutEmpty(f?.properties?.[k], x)]));
  }

  /** Forms that cannot be described are sent without the description. */
  const formHint = (form: unknown): string => `Reply with a single JSON value only, with no Markdown and no commentary.${form === undefined ? "" : ` Schema: ${JSON.stringify(form)}`}`;

  async function firstReady(): Promise<{ p: ProviderConfig; key: string | undefined } | undefined> {
    // As they are now: somebody may have just entered or taken one out.
    keys.clear();
    for (const p of cfg().providers) {
      const key = await secret(p.keyName);
      if (providerState(p, key !== undefined, breaker.isOpen(p.name)) === "ready") return { p, key };
    }
    return undefined;
  }

  return {
    prompts,

    async extract<T>(schema: z.ZodType<T>, input: AiInput, o: AiCallOpts): Promise<T> {
      return structured(schema, input, o);
    },

    async write(input, o) {
      const { prompt, system, turns } = await prepare(input, o, []);
      return (await run(system, turns, o, prompt)).text;
    },

    async converse(input, o): Promise<AiAnswer> {
      const { prompt, system, turns } = await prepare(input, o, []);
      const r = await run(system, turns, o, prompt, undefined, { tools: input.tools.map((t) => ({ ...t, parameters: withoutLimits(t.parameters) as Record<string, unknown> })), steps: input.steps, ...(input.mustCall === true ? { mustCall: true } : {}) });
      return { text: r.text, calls: r.calls ?? [], ...(r.message !== undefined ? { raw: { api: r.api, message: r.message } } : {}) };
    },

    async classify<K extends string>(options: K[], input: AiInput, o: AiCallOpts) {
      if (options.length === 0) throw new Error("classify needs at least one option");
      const schema = z.object({ choice: z.enum(options as [K, ...K[]]), confidence: z.number().min(0).max(1) });
      const hint = `Choose exactly one of: ${options.map((x) => JSON.stringify(x)).join(", ")}. Reply with JSON only: {"choice": <one option>, "confidence": <number from 0 to 1>}.`;
      return structured(schema, input, o, hint);
    },

    spend() {
      const { day, month } = ledger.periods();
      return { monthUsd: ledger.spentSince(month.since), capUsd: cfg().monthlyUsd, byFeature: ledger.spentByFeatureSince(month.since), dayUsd: ledger.spentSince(day.since) };
    },

    async status() {
      const out: ProviderStatus[] = [];
      for (const p of cfg().providers) {
        const key = await secret(p.keyName);
        out.push({ name: p.name, model: p.model, tiers: p.tiers, state: providerState(p, key !== undefined, breaker.isOpen(p.name)), price: p.price ? "set" : "default" });
      }
      return out;
    },

    async models(name) {
      const s = cfg();
      const p = s.providers.find((x) => x.name === name);
      if (!p) throw new Error(`No AI provider called "${name}"`);
      return listModels(p, await secret(p.keyName), s.timeoutMs, fetchImpl);
    },

    async probe() {
      const ready = await firstReady();
      if (!ready) return { ok: false, detail: "no AI provider is ready" };
      try {
        const list = await listModels(ready.p, ready.key, cfg().timeoutMs, fetchImpl);
        return { ok: true, detail: `${ready.p.name}: ${list.length} models` };
      } catch (e) {
        return { ok: false, detail: describe(e) };
      }
    },
  };
}
