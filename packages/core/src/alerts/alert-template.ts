import { loadTemplates, renderTemplate } from "../features/templates.js";

/**
 * An alert whose words live in a template (`<templatesDir>/<lang>/<name>.md`, beside the core's `help` template), in
 * Vietnamese and English. The first line is the title; the rest, after a blank line, the detail.
 */
export function alertFromTemplate(templatesDir: string, name: string, data: Record<string, unknown> = {}): { titleVi: string; detailVi: string; titleEn: string; detailEn: string } {
  const all = loadTemplates(templatesDir);
  const one = (lang: "vi" | "en"): { title: string; detail: string } => {
    const t = all.find((x) => x.name === name && x.lang === lang);
    if (!t) throw new Error(`Template ${lang}/${name} is missing`);
    const [title = "", ...rest] = renderTemplate(t.source, data, lang).trim().split(/\r?\n/);
    return { title: title.trim(), detail: rest.join("\n").trim() };
  };
  const vi = one("vi");
  const en = one("en");
  return { titleVi: vi.title, detailVi: vi.detail, titleEn: en.title, detailEn: en.detail };
}
