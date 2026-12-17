/** Replaces comments with spaces and string literals with empty quotes, so keywords inside them are never matched. */
function blank(sql: string): string {
  let out = "";
  let i = 0;
  while (i < sql.length) {
    const c = sql[i]!;
    const next = sql[i + 1];
    if (c === "-" && next === "-") {
      while (i < sql.length && sql[i] !== "\n") i++;
      out += " ";
    } else if (c === "/" && next === "*") {
      const end = sql.indexOf("*/", i + 2);
      i = end === -1 ? sql.length : end + 2;
      out += " ";
    } else if (c === "'") {
      i++;
      while (i < sql.length) {
        if (sql[i] === "'" && sql[i + 1] === "'") i += 2;
        else if (sql[i] === "'") break;
        else i++;
      }
      i++;
      out += "''";
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

function statements(sql: string): string[] {
  return blank(sql)
    .split(";")
    .map((s) => s.replace(/\s+/g, " ").trim())
    .filter((s) => s.length > 0);
}

/** Problems that make a migration non-additive. An empty list means the migration is allowed. */
export function lintAdditive(sql: string): string[] {
  const problems: string[] = [];
  for (const st of statements(sql)) {
    const short = st.length > 80 ? `${st.slice(0, 80)}...` : st;
    if (/^DROP\b/i.test(st) || /\bDROP\s+COLUMN\b/i.test(st)) problems.push(`DROP is not allowed: ${short}`);
    else if (/^ALTER\s+TABLE\b.*\bRENAME\b/i.test(st)) problems.push(`RENAME is not allowed: ${short}`);
    else if (/^ALTER\s+TABLE\b.*\bADD\b/i.test(st) && /\bNOT\s+NULL\b/i.test(st) && !/\bDEFAULT\b/i.test(st)) {
      problems.push(`ADD COLUMN ... NOT NULL needs a DEFAULT: ${short}`);
    }
  }
  return problems;
}

const CREATE_TARGET = /^CREATE\s+(?:VIRTUAL\s+TABLE|(?:UNIQUE\s+)?INDEX|TABLE)\s+(?:IF\s+NOT\s+EXISTS\s+)?((?:[\w"`[\]]+\.)?[\w"`[\]]+)/i;

/** Every table or index a feature migration creates must carry the feature's prefix `f_<id>_`. */
export function lintFeatureTables(sql: string, featureId: string): string[] {
  const prefix = `f_${featureId.replace(/-/g, "_")}_`;
  const problems: string[] = [];
  for (const st of statements(sql)) {
    const match = CREATE_TARGET.exec(st);
    if (!match) continue;
    const name = match[1]!.split(".").pop()!.replace(/^["`[]|["`\]]$/g, "");
    if (!name.startsWith(prefix)) problems.push(`"${name}" must start with ${prefix}`);
  }
  return problems;
}
