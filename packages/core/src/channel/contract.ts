import { noteOf, type Channel, type IncomingEvent, type MessageRef } from "./channel.js";

/** `skipped` means the check was not verified (it is not a pass). */
export type CheckResult = { id: string; ok: boolean; detailVi: string; skipped?: boolean };

type ChannelContractOptions = {
  /** True only for a channel that may post to `testThreadId` (never a production group). */
  canSend: boolean;
  testThreadId?: string;
  testThreadKind?: "user" | "group";
  /** Makes the channel under test produce an incoming message (a fake does it directly; a live one is driven by hand). */
  deliver?: (e: Partial<IncomingEvent>) => void;
  timeoutMs?: number;
  /** The bot runs on this channel: it is looked at, never started. A second start takes the line from whoever listens, and the bot hears nothing more. */
  running?: boolean;
};

export const CONTRACT_CHECK_IDS = ["start-status", "list-groups", "event-shape", "send-shape", "react", "typing", "pin"] as const;

const DEFAULT_TIMEOUT_MS = 5000;

const isString = (v: unknown): v is string => typeof v === "string" && v.length > 0;

function messageRefProblem(ref: unknown): string | undefined {
  if (typeof ref !== "object" || ref === null) return "thiếu ref";
  const r = ref as Record<string, unknown>;
  if (!isString(r.msgId) || !isString(r.cliMsgId) || !isString(r.threadId)) return "ref thiếu msgId, cliMsgId hoặc threadId";
  if (r.threadKind !== "user" && r.threadKind !== "group") return "ref có threadKind không hợp lệ";
  return undefined;
}

function eventProblem(e: IncomingEvent): string | undefined {
  if (!isString(e.msgId)) return "thiếu msgId";
  const ref = messageRefProblem(e.ref);
  if (ref) return ref;
  if (!isString(e.threadId) || (e.threadKind !== "user" && e.threadKind !== "group")) return "thiếu threadId hoặc threadKind";
  if (!isString(e.senderId) || typeof e.senderName !== "string") return "thiếu senderId hoặc senderName";
  if (!Array.isArray(e.mentions) || !Array.isArray(e.attachments)) return "mentions và attachments phải là mảng";
  if (!(e.at instanceof Date) || Number.isNaN(e.at.getTime())) return "at phải là Date hợp lệ";
  return undefined;
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`quá ${ms} ms: ${label}`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

const describeError = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/**
 * Checks that a channel behaves as the platform expects. Framework-free: the testkit wraps it for vitest and
 * the bot's `check` command runs it against a live channel.
 */
export async function channelContractChecks(channel: Channel, opts: ChannelContractOptions): Promise<CheckResult[]> {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const results: CheckResult[] = [];
  const listeners = new Set<(e: IncomingEvent) => void>();

  const run = async (id: string, body: () => Promise<string | CheckResult>): Promise<void> => {
    try {
      const out = await body();
      results.push(typeof out === "string" ? { id, ok: true, detailVi: out } : out);
    } catch (err) {
      results.push({ id, ok: false, detailVi: describeError(err) });
    }
  };
  const skip = (id: string, detailVi: string): void => {
    results.push({ id, ok: true, skipped: true, detailVi });
  };

  await run("start-status", async () => {
    if (opts.running !== true) {
      await withTimeout(
        channel.start((e) => {
          for (const fn of [...listeners]) fn(e);
        }),
        timeoutMs,
        "start",
      );
    }
    const s = channel.status();
    if (typeof s.connected !== "boolean") return { id: "start-status", ok: false, detailVi: "status().connected phải là true hoặc false" };
    return `${opts.running === true ? "Đang chạy" : "Đã khởi động"}, trạng thái ${s.connected ? "đã kết nối" : "chưa kết nối"}.`;
  });

  await run("list-groups", async () => {
    const groups = await withTimeout(channel.listGroups(), timeoutMs, "listGroups");
    if (!Array.isArray(groups)) return { id: "list-groups", ok: false, detailVi: "listGroups phải trả về một mảng" };
    for (const g of groups) {
      if (!isString(g.id) || typeof g.name !== "string" || typeof g.memberCount !== "number") {
        return { id: "list-groups", ok: false, detailVi: "một nhóm thiếu id, name hoặc memberCount" };
      }
    }
    return `Có ${groups.length} nhóm, đúng dạng.`;
  });

  if (opts.deliver === undefined) {
    skip("event-shape", "Bỏ qua: không có cách tạo tin nhắn đến.");
  } else {
    const deliver = opts.deliver;
    await run("event-shape", async () => {
      const arrived = new Promise<IncomingEvent>((resolve) => {
        const fn = (e: IncomingEvent): void => {
          listeners.delete(fn);
          resolve(e);
        };
        listeners.add(fn);
      });
      deliver({ kind: "message", text: "kiểm tra kênh" });
      const event = await withTimeout(arrived, timeoutMs, "chờ tin nhắn đến");
      const problem = eventProblem(event);
      return problem ? { id: "event-shape", ok: false, detailVi: `Sự kiện đến sai dạng: ${problem}.` } : "Sự kiện đến đúng dạng.";
    });
  }

  let sent: { threadId: string; threadKind: "user" | "group"; msgId: string; cliMsgId?: string } | undefined;
  if (!opts.canSend) {
    skip("send-shape", "Bỏ qua: kênh này không được phép gửi thử.");
  } else if (opts.testThreadId === undefined) {
    results.push({ id: "send-shape", ok: false, detailVi: "Thiếu nhóm thử nghiệm để kiểm tra gửi tin" });
  } else {
    const threadId = opts.testThreadId;
    const threadKind = opts.testThreadKind ?? "group";
    await run("send-shape", async () => {
      const result = await withTimeout(channel.send({ threadId, threadKind, text: "Tin nhắn kiểm tra kênh" }), timeoutMs, "send");
      if (!isString(result?.msgId) || !(result.at instanceof Date)) {
        return { id: "send-shape", ok: false, detailVi: "send phải trả về msgId và at" };
      }
      sent = { threadId, threadKind, msgId: result.msgId, ...(result.cliMsgId ? { cliMsgId: result.cliMsgId } : {}) };
      return "Gửi thử thành công và trả về SentRef đúng dạng.";
    });
  }

  if (!opts.canSend) {
    skip("react", "Bỏ qua: kênh này không được phép gửi thử.");
  } else if (sent === undefined) {
    results.push({ id: "react", ok: false, detailVi: "Chưa gửi được tin thử nên không thể kiểm tra thả cảm xúc" });
  } else if (sent.cliMsgId === undefined) {
    results.push({ id: "react", ok: false, detailVi: "Kênh không trả về cliMsgId" });
  } else {
    const ref: MessageRef = { msgId: sent.msgId, cliMsgId: sent.cliMsgId, threadId: sent.threadId, threadKind: sent.threadKind };
    await run("react", async () => {
      await withTimeout(channel.react(ref, "👍"), timeoutMs, "react");
      return "Thả cảm xúc thành công.";
    });
  }

  if (channel.typing === undefined) {
    skip("typing", "Bỏ qua: kênh này không hiện “đang soạn tin”.");
  } else if (!opts.canSend || opts.testThreadId === undefined) {
    skip("typing", "Bỏ qua: kênh này không được phép gửi thử.");
  } else {
    const typing = channel.typing.bind(channel);
    const threadId = opts.testThreadId;
    await run("typing", async () => {
      await withTimeout(typing(threadId, opts.testThreadKind ?? "group"), timeoutMs, "typing");
      return "Hiện “đang soạn tin” thành công.";
    });
  }

  if (!opts.canSend || opts.testThreadId === undefined || opts.testThreadKind === "user") {
    skip("pin", "Bỏ qua: kênh này không được phép ghim thử.");
  } else {
    const threadId = opts.testThreadId;
    await run("pin", async () => {
      const r = await withTimeout(channel.send({ threadId, threadKind: "group", text: "Ghi chú kiểm tra kênh", pin: {} }), timeoutMs, "send pin");
      if (r.pinned === undefined) return { id: "pin", ok: true, skipped: true, detailVi: "Bỏ qua: kênh này chưa biết ghim, đã gửi thành tin." };
      const note = noteOf(r.msgId);
      if (r.pinned !== (note !== undefined && note !== "") || r.msgId === "") return { id: "pin", ok: false, detailVi: "ghim được thì send phải trả về số của ghi chú, không thì số của tin đã gửi thay" };
      return r.pinned ? "Ghim thành công và trả về số của ghi chú." : "Nhóm không cho ghim: đã gửi thành tin.";
    });
  }

  return results;
}
