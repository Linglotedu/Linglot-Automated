import { randomUUID } from "node:crypto";
import type { Db } from "../db/database.js";
import type { Clock } from "../time/clock.js";
import type { EventBus } from "../events/bus.js";
import type { CoreEvents } from "../events/types.js";
import type { PlatformLog, SchedulePort } from "../features/feature.js";
import type { AskHandle, AskQuestion, Asks } from "./ask.js";

export type WorkflowCtx = {
  workflowId: string;
  now(): Date;
  /** Asks a person; the answer arrives as the event `ask.resolved` with an `AskResult & { askId }` payload. */
  ask(q: AskQuestion): AskHandle;
  log: Pick<PlatformLog, "info" | "warn" | "error">;
};

export type StateDef<S extends string, D> = {
  /** Runs when the state is entered; may return the next state. */
  onEnter?: (ctx: WorkflowCtx, data: D) => Promise<S | void>;
  /** Handlers by event name. Each may change `data` and returns the next state. */
  on?: Record<string, (ctx: WorkflowCtx, data: D, payload: unknown) => Promise<S>>;
  timeoutAfter?: (data: D) => Date;
  onTimeout?: (ctx: WorkflowCtx, data: D) => Promise<S>;
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type WorkflowDef<S extends string = any, D = any> = {
  id: string;
  initial: S;
  states: Record<S, StateDef<S, D>>;
  final: S[];
};

export function defineWorkflow<S extends string, D>(w: WorkflowDef<S, D>): WorkflowDef<S, D> {
  if (!w.id) throw new Error("A workflow needs an id");
  if (!(w.initial in w.states)) throw new Error(`Workflow "${w.id}": initial state "${w.initial}" is not defined`);
  for (const f of w.final) if (!(f in w.states)) throw new Error(`Workflow "${w.id}": final state "${f}" is not defined`);
  return w;
}

export type WorkflowEngineDeps = {
  db: Db;
  clock: Pick<Clock, "now">;
  schedule: SchedulePort;
  asks: Pick<Asks, "ask" | "onResolve" | "resume">;
  events: Pick<EventBus<CoreEvents>, "emit">;
  log: Pick<PlatformLog, "info" | "warn" | "error">;
};

type Row = { id: string; def_id: string; state: string; data_json: string; next_timeout_at: string | null; updated_at: string };

const TIMEOUT = "core-workflow.timeout";
const FAILED = "__failed";

/**
 * Persisted state machines. State, data and the next timeout live in `workflows`; timeouts are persisted timers,
 * so a restart loses nothing. Definitions must be `register`ed again at every start. A restart during `onEnter`
 * does not re-run it. Events for one workflow run one at a time.
 */
export class WorkflowEngine {
  private readonly defs = new Map<string, WorkflowDef<string, unknown>>();
  private readonly chains = new Map<string, Promise<unknown>>();

  constructor(private readonly d: WorkflowEngineDeps) {
    d.schedule.registerHandler(TIMEOUT, (p) => this.onTimeout(p as { id: string; at: string }));
    d.asks.onResolve(async (askId, result, context) => {
      const wid = context["workflowId"];
      if (typeof wid !== "string") return true;
      const row = this.row(wid);
      if (!row) return true;
      if (!this.defs.has(row.def_id)) return false; // retried when the definition registers
      await this.dispatch(wid, "ask.resolved", { askId, ...result });
      return true;
    });
  }

  register<S extends string, D>(def: WorkflowDef<S, D>): void {
    this.defs.set(def.id, def as unknown as WorkflowDef<string, unknown>);
    this.d.asks.resume();
  }

  /** Stores a new run and enters its initial state. Returns the run's id at once; `idle()` waits for the entry to finish. */
  start<S extends string, D>(def: WorkflowDef<S, D>, data: D): string {
    this.register(def);
    const id = randomUUID();
    this.d.db
      .prepare("INSERT INTO workflows (id, def_id, state, data_json, updated_at) VALUES (?, ?, ?, ?, ?)")
      .run(id, def.id, def.initial, JSON.stringify(data), this.d.clock.now().toISOString());
    void this.serial(id, () => this.enter(id, def.initial));
    return id;
  }

  /** Delivers an event to a run. False when the run is unknown, finished, or its state has no handler for it. */
  dispatch(id: string, event: string, payload?: unknown): Promise<boolean> {
    return this.serial(id, async () => {
      const row = this.row(id);
      const def = row && this.defs.get(row.def_id);
      if (!row || !def || def.final.includes(row.state)) return false;
      const handler = def.states[row.state]?.on?.[event];
      if (!handler) return false;
      const data = JSON.parse(row.data_json) as unknown;
      return this.guard(id, async () => {
        const next = await handler(this.ctx(id), data, payload);
        this.save(id, row.state, data);
        await this.move(id, next);
        return true;
      }, false);
    });
  }

  state(id: string): string | undefined {
    return this.row(id)?.state;
  }

  async idle(): Promise<void> {
    while (this.chains.size > 0) await Promise.allSettled([...this.chains.values()]);
  }

  private ctx(id: string): WorkflowCtx {
    return {
      workflowId: id,
      now: () => this.d.clock.now(),
      ask: (q) => this.d.asks.ask({ ...q, context: { ...q.context, workflowId: id } }),
      log: this.d.log,
    };
  }

  private async onTimeout(p: { id: string; at: string }): Promise<void> {
    await this.serial(p.id, async () => {
      const row = this.row(p.id);
      const def = row && this.defs.get(row.def_id);
      if (!row || !def || row.next_timeout_at !== p.at || def.final.includes(row.state)) return;
      const onTimeout = def.states[row.state]?.onTimeout;
      if (!onTimeout) return;
      const data = JSON.parse(row.data_json) as unknown;
      await this.guard(p.id, async () => {
        const next = await onTimeout(this.ctx(p.id), data);
        this.save(p.id, row.state, data);
        await this.move(p.id, next);
      }, undefined);
    });
  }

  /** Moves to `state`, runs its entry and follows any further transition it returns. */
  private async move(id: string, state: string): Promise<void> {
    let next: string | undefined = state;
    while (next !== undefined) next = await this.enter(id, next);
  }

  private async enter(id: string, state: string): Promise<string | undefined> {
    const row = this.row(id);
    const def = row && this.defs.get(row.def_id);
    if (!row || !def) return undefined;
    const data = JSON.parse(row.data_json) as unknown;
    const sd = def.states[state];
    const timeout = !def.final.includes(state) && sd?.timeoutAfter ? sd.timeoutAfter(data) : undefined;
    this.d.db
      .prepare("UPDATE workflows SET state = ?, next_timeout_at = ?, updated_at = ? WHERE id = ?")
      .run(state, timeout ? timeout.toISOString() : null, this.d.clock.now().toISOString(), id);
    if (timeout) this.d.schedule.once(`wf:${id}:timeout`, timeout, TIMEOUT, { id, at: timeout.toISOString() });
    else this.d.schedule.cancel(`wf:${id}:timeout`);
    if (def.final.includes(state)) {
      await this.d.events.emit("workflow.finished", { workflowId: id, status: "done", at: this.d.clock.now(), outcome: state });
      return undefined;
    }
    if (!sd?.onEnter) return undefined;
    return this.guard(id, async () => {
      const next = await sd.onEnter?.(this.ctx(id), data);
      this.save(id, state, data);
      return next === undefined ? undefined : next;
    }, undefined);
  }

  private save(id: string, state: string, data: unknown): void {
    this.d.db.prepare("UPDATE workflows SET data_json = ?, updated_at = ? WHERE id = ? AND state = ?").run(JSON.stringify(data), this.d.clock.now().toISOString(), id, state);
  }

  /** A throwing handler marks the run failed instead of leaving it half-moved. */
  private async guard<T>(id: string, fn: () => Promise<T>, onError: T): Promise<T> {
    try {
      return await fn();
    } catch (err) {
      this.d.log.error({ err, workflowId: id }, "workflow step failed");
      this.d.db.prepare("UPDATE workflows SET state = ?, next_timeout_at = NULL, updated_at = ? WHERE id = ?").run(FAILED, this.d.clock.now().toISOString(), id);
      this.d.schedule.cancel(`wf:${id}:timeout`);
      await this.d.events.emit("workflow.finished", { workflowId: id, status: "failed", at: this.d.clock.now(), outcome: FAILED });
      return onError;
    }
  }

  private serial<T>(id: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.chains.get(id) ?? Promise.resolve();
    const run = prev.then(fn, fn);
    const tail = run.catch(() => undefined).finally(() => {
      if (this.chains.get(id) === tail) this.chains.delete(id);
    });
    this.chains.set(id, tail);
    return run;
  }

  private row(id: string): Row | undefined {
    return this.d.db.prepare("SELECT * FROM workflows WHERE id = ?").get(id) as Row | undefined;
  }
}



