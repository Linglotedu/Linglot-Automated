import { loadTemplates, renderTemplate } from "../features/templates.js";

/**
 * An alert whose words live in a template (`<templatesDir>/<lang>/<name>.md`, beside the core's `help` template), so
 * a second language is a new file, not new code. The first line is the title; the rest, after a blank line, the detail.
 */
export function alertFromTemplate(templatesDir: string, name: string, data: Record<string, unknown> = {}, lang = "vi"): { titleVi: string; detailVi: string } {
  const t = loadTemplates(templatesDir).find((x) => x.name === name && x.lang === lang);
  if (!t) throw new Error(`Template ${lang}/${name} is missing`);
  const [title = "", ...rest] = renderTemplate(t.source, data).trim().split(/\r?\n/);
  return { titleVi: title.trim(), detailVi: rest.join("\n").trim() };
}
