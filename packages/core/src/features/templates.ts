import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { isBi, type Bi, type Lang } from "../i18n/lang.js";
import { PERSONA_TOKENS } from "../i18n/persona.js";

/** Names that need no data: the outbox fills them in (the persona tokens). */
const RESERVED: ReadonlySet<string> = new Set(PERSONA_TOKENS);

/** A template could not be rendered. `variable` names the missing or unusable variable when that is the cause. */
export class TemplateError extends Error {
  constructor(
    message: string,
    readonly variable?: string,
  ) {
    super(message);
    this.name = "TemplateError";
  }
}

type Node =
  | { t: "text"; text: string }
  | { t: "var"; name: string }
  | { t: "each"; name: string; body: Node[] }
  | { t: "if"; name: string; body: Node[] };

const TAG = /\{\{\s*([^{}]*?)\s*\}\}/g;

function parse(source: string): Node[] {
  const root: Node[] = [];
  const stack: { kind: "each" | "if"; name: string; body: Node[] }[] = [];
  let current = root;
  let last = 0;
  for (const m of source.matchAll(TAG)) {
    if (m.index > last) current.push({ t: "text", text: source.slice(last, m.index) });
    last = m.index + m[0].length;
    const tag = m[1]!;
    const open = /^#(each|if)\s+(\S+)$/.exec(tag);
    if (open) {
      const block = { kind: open[1] as "each" | "if", name: open[2]!, body: [] as Node[] };
      current.push({ t: block.kind, name: block.name, body: block.body });
      stack.push(block);
      current = block.body;
    } else if (/^\/(each|if)$/.test(tag)) {
      const top = stack.pop();
      if (!top || top.kind !== tag.slice(1)) throw new TemplateError(`Unexpected {{${tag}}}`);
      current = stack.length > 0 ? stack[stack.length - 1]!.body : root;
    } else if (tag === "" || tag.startsWith("#") || tag.startsWith("/")) {
      throw new TemplateError(`Cannot read the tag {{${tag}}}`);
    } else {
      current.push({ t: "var", name: tag });
    }
  }
  if (last < source.length) current.push({ t: "text", text: source.slice(last) });
  if (stack.length > 0) throw new TemplateError(`Block "${stack[stack.length - 1]!.kind} ${stack[stack.length - 1]!.name}" is never closed`);
  return root;
}

type Scope = { data: unknown; parent: Scope | undefined };

/** Looks `name` (dotted) up the scope chain; `undefined` when absent. */
function lookup(name: string, scope: Scope): unknown {
  if (name === "this") return scope.data;
  const [head, ...rest] = name.split(".") as [string, ...string[]];
  for (let s: Scope | undefined = scope; s; s = s.parent) {
    if (s.data !== null && typeof s.data === "object" && Object.hasOwn(s.data, head)) {
      let value: unknown = (s.data as Record<string, unknown>)[head];
      for (const k of rest) {
        if (value === null || typeof value !== "object" || !Object.hasOwn(value, k)) return undefined;
        value = (value as Record<string, unknown>)[k];
      }
      return value;
    }
  }
  return undefined;
}

function need(name: string, scope: Scope): unknown {
  const v = lookup(name, scope);
  if (v === undefined || v === null) throw new TemplateError(`Template variable "${name}" is missing`, name);
  return v;
}

function run(nodes: Node[], scope: Scope, lang: Lang): string {
  let out = "";
  for (const n of nodes) {
    if (n.t === "text") out += n.text;
    else if (n.t === "var") {
      // The persona tokens stay as they are: the outbox fills them in (see i18n/persona.ts).
      if (RESERVED.has(n.name) && lookup(n.name, scope) === undefined) {
        out += `{{${n.name}}}`;
        continue;
      }
      const found = need(n.name, scope);
      // A value given in both languages renders in the template's own language.
      const v = isBi(found) ? found[lang] : found;
      if (typeof v !== "string" && typeof v !== "number" && typeof v !== "boolean") throw new TemplateError(`Template variable "${n.name}" is not text or a number`, n.name);
      out += String(v);
    } else if (n.t === "if") {
      const raw = lookup(n.name, scope); // a missing or null value is simply false
      const v = isBi(raw) ? raw[lang] : raw;
      const truthy = Array.isArray(v) ? v.length > 0 : Boolean(v);
      if (truthy) out += run(n.body, scope, lang);
    } else {
      const v = need(n.name, scope);
      if (!Array.isArray(v)) throw new TemplateError(`Template variable "${n.name}" is not a list`, n.name);
      for (const item of v) out += run(n.body, { data: item, parent: scope }, lang);
    }
  }
  return out;
}

/**
 * `{{name}}` (dotted paths allowed), `{{#each list}}...{{this}}...{{/each}}` and `{{#if x}}...{{/if}}`.
 * A missing variable throws `TemplateError` naming it: a template never renders an empty hole.
 * A value `{ vi, en }` renders as the text of `lang`, so one sample and one data object serve both languages.
 * The result is NFC-normalized (every person-facing string is).
 */
export function renderTemplate(source: string, data: Record<string, unknown>, lang: Lang = "vi"): string {
  return run(parse(source), { data, parent: undefined }, lang).normalize("NFC");
}

/**
 * The data names a template reads at its top level: plain variables (the first part of a dotted path), `#each` lists and
 * `#if` flags. Names inside an `#each` body belong to the list's items and are not counted. The `vi` and `en` versions of
 * a template must read the same names, so one sample serves both.
 */
export function templateVariables(source: string): string[] {
  const names = new Set<string>();
  const walk = (nodes: Node[]): void => {
    for (const n of nodes) {
      if (n.t === "var") {
        if (n.name !== "this" && !RESERVED.has(n.name)) names.add(n.name.split(".")[0]!);
      } else if (n.t === "if") {
        names.add(n.name.split(".")[0]!);
        walk(n.body);
      } else if (n.t === "each") names.add(n.name.split(".")[0]!);
    }
  };
  walk(parse(source));
  return [...names].sort();
}

/** Renders `source` in Vietnamese and English (the two files of one template) with the same data. */
export function renderBoth(sources: Bi, data: Record<string, unknown>): Bi {
  return { vi: renderTemplate(sources.vi, data, "vi"), en: renderTemplate(sources.en, data, "en") };
}

export type LoadedTemplate = { name: string; lang: string; source: string; sample: Record<string, unknown> };

/**
 * Reads `<dir>/<lang>/<name>.md` with its sample. The sample is shared between the languages: it lives beside the
 * Vietnamese file (`vi/<name>.sample.json`) and every language renders it. A template without a sample, a sample that
 * is not a JSON object, or a missing folder throws (the feature then fails to load).
 */
export function loadTemplates(dir: string): LoadedTemplate[] {
  if (!existsSync(dir) || !statSync(dir).isDirectory()) throw new Error(`Templates folder not found: ${dir}`);
  const out: LoadedTemplate[] = [];
  for (const lang of readdirSync(dir).sort()) {
    const langDir = join(dir, lang);
    if (!statSync(langDir).isDirectory()) continue;
    for (const file of readdirSync(langDir).sort()) {
      if (!file.endsWith(".md")) continue;
      const name = file.slice(0, -3);
      const own = join(langDir, `${name}.sample.json`);
      const samplePath = existsSync(own) ? own : join(dir, "vi", `${name}.sample.json`);
      if (!existsSync(samplePath)) throw new Error(`Template ${lang}/${name}.md has no ${name}.sample.json (it lives in vi/)`);
      let sample: unknown;
      try {
        sample = JSON.parse(readFileSync(samplePath, "utf8"));
      } catch {
        throw new Error(`Sample ${lang}/${name}.sample.json is not valid JSON`);
      }
      if (sample === null || typeof sample !== "object" || Array.isArray(sample)) throw new Error(`Sample ${lang}/${name}.sample.json must be a JSON object`);
      parse(readFileSync(join(langDir, file), "utf8")); // fail early on a broken template
      out.push({ name, lang, source: readFileSync(join(langDir, file), "utf8"), sample: sample as Record<string, unknown> });
    }
  }
  return out;
}

/** A feature's templates: one language, or both at once (the outbox then picks the language of whoever reads it). */
export type TemplatesPort = {
  render(name: string, data: Record<string, unknown>, lang?: Lang): string;
  both(name: string, data: Record<string, unknown>): Bi;
};
