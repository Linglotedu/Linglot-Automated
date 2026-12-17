const MAX_DEPTH = 6;
const MAX_STRING = 300;
const DENY = new Set([
  "text", "content", "message", "body", "caption", "token", "accesstoken", "apikey", "api_key",
  "authorization", "cookie", "cookies", "password", "secret", "secretkey", "session", "imei",
  "useragent", "credentials", "phone",
]);

function denied(key: string): boolean {
  const k = key.toLowerCase();
  return DENY.has(k) || k.startsWith("zpw");
}

/** An error reduced to its name, code and stack frames; the message line (which may hold text) is dropped. */
export function serializeError(value: unknown): unknown {
  if (!(value instanceof Error)) return value;
  const code = (value as { code?: unknown }).code;
  const frames = (value.stack ?? "").split("\n").filter((l) => /^\s+at /.test(l)).join("\n");
  return {
    type: value.name,
    ...(typeof code === "string" || typeof code === "number" ? { code } : {}),
    stack: frames,
  };
}

function walk(value: unknown, depth: number): unknown {
  if (typeof value === "string") return value.length > MAX_STRING ? `${value.slice(0, MAX_STRING)}…` : value;
  if (value === null || typeof value !== "object") return typeof value === "function" ? "[function]" : value;
  if (value instanceof Error) return serializeError(value);
  if (value instanceof Date) return value;
  if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) return "[binary]";
  if (depth >= MAX_DEPTH) return "[deep]";
  if (Array.isArray(value)) return value.map((v) => walk(v, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) out[k] = denied(k) ? "[redacted]" : walk(v, depth + 1);
  return out;
}

/** Last line of defence run on every log object: deny-listed keys at any depth, long strings, errors. */
export function sanitizeLogObject(obj: Record<string, unknown>): Record<string, unknown> {
  return walk(obj, 0) as Record<string, unknown>;
}
