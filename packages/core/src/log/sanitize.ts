const MAX_DEPTH = 6;
const MAX_STRING = 300;
/** Any key containing one of these (case-insensitive) is redacted, unless it is in SAFE_KEYS. */
const DENY_PARTS = [
  'token', 'secret', 'cookie', 'session', 'password', 'passwd', 'auth', 'apikey', 'api_key', 'phone',
  'imei', 'useragent', 'credential', 'text', 'content', 'message', 'body', 'caption', 'zpw',
];
/** Structural keys that contain a denied word but carry no message text or secret. */
const SAFE_KEYS = new Set(['msgid', 'messageid', 'climsgid', 'textlength']);

function denied(key: string): boolean {
  const k = key.toLowerCase();
  if (SAFE_KEYS.has(k)) return false;
  return DENY_PARTS.some((p) => k.includes(p));
}

/** An error reduced to its name, code and stack frames; the message line (which may hold text) is dropped. */
export function serializeError(value: unknown): unknown {
  if (!(value instanceof Error)) return value;
  const code = (value as { code?: unknown }).code;
  const stack = value.stack ?? '';
  const header = [`${value.name}: ${value.message}`, `Error: ${value.message}`, value.message === '' ? value.name : undefined].find(
    (h) => h !== undefined && stack.startsWith(h),
  );
  // Without a recognisable header line we cannot tell frames from message text, so keep no stack.
  const frames = header === undefined ? '' : stack.slice(header.length).split('\n').filter((l) => /^\s+at /.test(l)).join('\n');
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
