import pino from "pino";
import { systemClock, type Clock } from "../time/clock.js";
import { currentCorrelationId } from "./correlation.js";
import { sanitizeLogObject, serializeError } from "./sanitize.js";
import { DailyFileStream } from "./daily-file-stream.js";

export type Logger = pino.Logger;
export type ClosableLogger = Logger & { close(): Promise<void> };

interface LoggerOptions {
  dir: string;
  level?: "debug" | "info" | "warn" | "error";
  /** Log files older than this many days are deleted at start. Default 90. */
  retentionDays?: number;
  clock?: Clock;
  /** Whose log this is; it names the files. Default "bot". */
  program?: "bot" | "zalo";
}

const REDACT_KEYS = ["text", "content", "token", "apiKey", "cookie", "password", "session"];
const REDACT_PATHS = REDACT_KEYS.flatMap((k) => [k, `*.${k}`]);

/**
 * Only these fields of an incoming event are ever logged. The text, the attachments' contents and
 * the raw zca-js payload are never written to disk.
 */
function serializeEvent(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null) return {};
  const e = value as Record<string, unknown>;
  return {
    kind: e.kind,
    msgId: e.msgId,
    threadId: e.threadId,
    threadKind: e.threadKind,
    senderId: e.senderId,
    attachments: Array.isArray(e.attachments) ? e.attachments.length : 0,
    at: e.at,
  };
}

/**
 * Callers must never interpolate message text, names or tokens into the log message string: the
 * sanitizer only inspects the object, not the `msg` line.
 */
export function createLogger(opts: LoggerOptions): ClosableLogger {
  const stream = new DailyFileStream(opts.dir, opts.retentionDays ?? 90, opts.clock ?? systemClock, opts.program);
  const logger = pino(
    {
      level: opts.level ?? "info",
      redact: { paths: REDACT_PATHS, censor: "[redacted]" },
      formatters: { log: sanitizeLogObject },
      serializers: { event: serializeEvent, err: serializeError },
      hooks: {
        // pino would copy an Error's message into msg, which the sanitizer never sees.
        logMethod(args, method) {
          const [first, second] = args as unknown[];
          const hasMessage = typeof first === 'string' || typeof second === 'string';
          const carriesError = first instanceof Error || (typeof first === 'object' && first !== null && ('err' in first || 'error' in first));
          if (carriesError && !hasMessage) method.apply(this, [first, 'error'] as unknown as Parameters<typeof method>);
          else method.apply(this, args);
        },
      },
      mixin() {
        const correlationId = currentCorrelationId();
        return correlationId === undefined ? {} : { correlationId };
      },
    },
    stream,
  );
  return Object.assign(logger, {
    close: () => new Promise<void>((resolve) => stream.end(() => resolve())),
  });
}
