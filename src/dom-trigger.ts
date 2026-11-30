import { resolveFlowModules } from './modules.js';
import { DEFAULT_PREFIX, assertEventName, getDocument } from './names.js';
import type {
  Concurrency,
  DomTriggerData,
  DomTriggerOptions,
  FlowsLike,
  RegisterModulesOptions,
  RegisterOptions,
  RunStatus,
  SchemaLike,
  TriggerDef,
} from './types.js';

const CONCURRENCY: ReadonlyArray<Concurrency> = ['drop', 'latest', 'queue', 'parallel'];

/** one (flowId, event) pair: the unit of concurrency */
interface Entry {
  flowId: string;
  event: string;
  concurrency: Concurrency;
  input?: SchemaLike;
  /** active runs: running, or waiting in `queue` */
  runs: Set<Run>;
  queue: Run[];
}

interface Run {
  runId: string;
  entry: Entry;
  data: DomTriggerData;
  target: EventTarget | null;
  controller: AbortController;
  started: boolean;
}

type ParsedTrigger = Pick<Entry, 'event' | 'concurrency'>;

function abortError(message: string): Error {
  return Object.assign(new Error(message), { name: 'AbortError', code: 'ABORT_ERR' });
}

let runCounter = 0;

function defaultRunId(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;

  if (c && typeof c.randomUUID === 'function') return c.randomUUID();

  runCounter += 1;
  return `${Date.now().toString(36)}-${runCounter.toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function defaultRoute(): string | undefined {
  const location = (globalThis as { location?: { pathname?: string } }).location;

  return location ? location.pathname : undefined;
}

function defaultOnError(error: unknown, info: { status: string; flowId: string; event: string }): void {
  console.error(`[dom-trigger] ${info.status}: flow "${info.flowId}" on "${info.event}"`, error);
}

function isSchemaLike(value: unknown): value is SchemaLike {
  const schema = value as SchemaLike | null;

  return !!schema && (typeof schema.safeParse === 'function' || typeof schema.parse === 'function');
}

function validate(schema: SchemaLike, value: unknown): { ok: true; data: unknown } | { ok: false; error: unknown } {
  try {
    if (typeof schema.safeParse !== 'function') return { ok: true, data: schema.parse!(value) };

    const result = schema.safeParse(value);

    return result.success ? { ok: true, data: result.data } : { ok: false, error: result.error ?? new Error('invalid input') };
  } catch (error) {
    return { ok: false, error };
  }
}

/** the valid dom triggers of a `triggers` list. Other trigger types are ignored, a bad dom trigger throws */
function parseTriggers(flowId: string, triggers: unknown, input: unknown): ParsedTrigger[] {
  if (typeof flowId !== 'string' || flowId === '') throw new TypeError('dom-trigger: flowId must be a non-empty string');
  if (!Array.isArray(triggers)) throw new TypeError(`dom-trigger: triggers of flow "${flowId}" must be an array`);

  const parsed: ParsedTrigger[] = [];

  for (const trigger of triggers as ReadonlyArray<Partial<TriggerDef> | null | undefined>) {
    if (!trigger || trigger.type !== 'dom') continue;

    const { event, concurrency = 'drop' } = trigger;

    assertEventName(event);

    if (CONCURRENCY.indexOf(concurrency) === -1) {
      throw new TypeError(`dom-trigger: invalid concurrency ${JSON.stringify(concurrency)} for "${event}" of flow "${flowId}", expected one of ${CONCURRENCY.join(', ')}`);
    }
    if (parsed.some((p) => p.event === event)) {
      throw new Error(`dom-trigger: flow "${flowId}" already listens to "${event}"`);
    }

    parsed.push({ event, concurrency });
  }

  if (parsed.length > 0 && input !== undefined && !isSchemaLike(input)) {
    throw new TypeError(`dom-trigger: input of flow "${flowId}" must have a safeParse() or a parse() method`);
  }

  return parsed;
}

export class DomTrigger {
  private readonly flows: FlowsLike;
  private readonly options: DomTriggerOptions;
  private readonly prefix: string;
  /** event name => the flows that listen to it */
  private readonly entries = new Map<string, Entry[]>();
  /** active runs by runId */
  private readonly runs = new Map<string, Run>();
  private readonly statusListeners = new Set<(status: RunStatus) => void>();
  /** set while started */
  private target: EventTarget | undefined;
  private listeners: AbortController | undefined;

  constructor(flows: FlowsLike, options: DomTriggerOptions = {}) {
    if (!flows || typeof flows.execute !== 'function') {
      throw new TypeError('dom-trigger: flows must have an execute() method');
    }

    this.flows = flows;
    this.options = options;
    this.prefix = options.prefix ?? DEFAULT_PREFIX;
  }

  /** add the dom triggers of an already registered flow. Returns the event names it now listens to */
  register(flowId: string, triggers: ReadonlyArray<TriggerDef | unknown>, opts: RegisterOptions = {}): string[] {
    const parsed = parseTriggers(flowId, triggers, opts.input);

    this.assertNew(flowId, parsed);
    return this.add(flowId, parsed, opts.input);
  }

  /**
   * register the dom triggers of every flow module of an eager glob:
   * `registerModules(import.meta.glob('./flows/**\/*.ts', { eager: true }), { base: './flows', registerFlows: true })`.
   * Flow ids are computed exactly like `flows.registerModules` does. Nothing is registered when a module is invalid.
   */
  registerModules(modules: Record<string, unknown>, opts: RegisterModulesOptions = {}): Array<{ flowId: string; events: string[] }> {
    const seen = new Set<string>();
    const plan = resolveFlowModules(modules, opts.base).map(({ flowId, module }) => {
      const parsed = parseTriggers(flowId, module.triggers === undefined ? [] : module.triggers, module.input);

      this.assertNew(flowId, parsed, seen);
      return { flowId, parsed, input: parsed.length > 0 ? (module.input as SchemaLike | undefined) : undefined };
    });

    if (opts.registerFlows && typeof this.flows.registerModules === 'function') {
      this.flows.registerModules(modules, opts.base === undefined ? {} : { base: opts.base });
    }

    return plan.map(({ flowId, parsed, input }) => ({ flowId, events: this.add(flowId, parsed, input) }));
  }

  /** remove the triggers of a flow, abort its running and queued runs, drop the listeners nobody needs any more */
  unregister(flowId: string): void {
    for (const [event, list] of [...this.entries]) {
      const removed = list.filter((entry) => entry.flowId === flowId);

      if (removed.length === 0) continue;

      const kept = list.filter((entry) => entry.flowId !== flowId);

      if (kept.length > 0) {
        this.entries.set(event, kept);
      } else {
        this.entries.delete(event);
        if (this.target) this.target.removeEventListener(this.prefix + event, this.onEvent);
      }

      removed.forEach((entry) => this.cancelRuns(entry, 'flow unregistered'));
    }
  }

  /**
   * start listening: one listener per event type on the target. Returns `stop`.
   * Without a target (SSR, no document) nothing happens. Calling it twice does not subscribe twice.
   */
  readonly start = (): (() => void) => {
    if (this.target) return this.stop;

    const target = this.options.target ?? getDocument();

    if (!target || typeof target.addEventListener !== 'function') return this.stop;

    this.target = target;
    this.listeners = new AbortController();
    for (const event of this.entries.keys()) this.listen(event);

    return this.stop;
  };

  /** remove every listener and abort every running or queued run. `start()` works again afterwards */
  readonly stop = (): void => {
    const { target, listeners } = this;

    this.target = undefined;
    this.listeners = undefined;

    if (target && listeners) {
      listeners.abort();
      // for targets that do not know the `signal` option of addEventListener
      for (const event of this.entries.keys()) target.removeEventListener(this.prefix + event, this.onEvent);
    }

    for (const list of [...this.entries.values()]) {
      list.forEach((entry) => this.cancelRuns(entry, 'dom-trigger stopped'));
    }
  };

  /** is a run active (running or queued)? Optionally only of one flow, or of one flow's event */
  isRunning(flowId?: string, event?: string): boolean {
    for (const { entry } of this.runs.values()) {
      if ((flowId === undefined || entry.flowId === flowId) && (event === undefined || entry.event === event)) return true;
    }

    return false;
  }

  /** the element the event of an active run was dispatched on, null once the run ended */
  getTarget(runId: string): EventTarget | null {
    const run = this.runs.get(runId);

    return run ? run.target : null;
  }

  /** subscribe to the status of every run. Returns the unsubscribe function */
  onStatus(listener: (status: RunStatus) => void): () => void {
    this.statusListeners.add(listener);
    return () => {
      this.statusListeners.delete(listener);
    };
  }

  private assertNew(flowId: string, parsed: ParsedTrigger[], seen?: Set<string>): void {
    for (const { event } of parsed) {
      const key = `${flowId}\n${event}`;
      const registered = (this.entries.get(event) || []).some((entry) => entry.flowId === flowId);

      if (registered || (seen && seen.has(key))) {
        throw new Error(`dom-trigger: flow "${flowId}" already listens to "${event}"`);
      }
      if (seen) seen.add(key);
    }
  }

  private add(flowId: string, parsed: ParsedTrigger[], input: SchemaLike | undefined): string[] {
    for (const { event, concurrency } of parsed) {
      const entry: Entry = { flowId, event, concurrency, input, runs: new Set(), queue: [] };
      const list = this.entries.get(event);

      if (list) {
        list.push(entry);
      } else {
        this.entries.set(event, [entry]);
        this.listen(event);
      }
    }

    return parsed.map((p) => p.event);
  }

  private listen(event: string): void {
    if (this.target && this.listeners) {
      this.target.addEventListener(this.prefix + event, this.onEvent, { signal: this.listeners.signal });
    }
  }

  private readonly onEvent = (event: Event): void => {
    const entries = this.entries.get(event.type.slice(this.prefix.length));

    if (!this.target || !entries || entries.length === 0) return;

    // tells the dispatcher that somebody handled it: `dispatchEvent` returns false
    event.preventDefault();

    const detail = (event as CustomEvent).detail;
    const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
    const target = path[0] || event.target;

    for (const entry of [...entries]) this.handle(entry, detail, target);
  };

  private handle(entry: Entry, rawDetail: unknown, target: EventTarget | null): void {
    const { flowId, event } = entry;
    let runId = '';

    try {
      runId = (this.options.runId || defaultRunId)();

      let detail = rawDetail;

      if (entry.input) {
        const result = validate(entry.input, detail);

        if (!result.ok) return this.report({ status: 'invalid', flowId, event, runId, error: result.error });

        detail = result.data;
      }

      if (entry.concurrency === 'drop' && entry.runs.size > 0) {
        return this.report({ status: 'dropped', flowId, event, runId });
      }

      const route = (this.options.route || defaultRoute)();
      const data: DomTriggerData = { event, detail, runId, source: { flowId, route } };
      const run: Run = { runId, entry, data, target, controller: new AbortController(), started: false };

      if (entry.concurrency === 'latest') this.cancelRuns(entry, 'superseded by a newer event');

      entry.runs.add(run);
      this.runs.set(runId, run);

      if (entry.concurrency === 'queue' && entry.runs.size > 1) entry.queue.push(run);
      else this.launch(run);
    } catch (error) {
      // a throwing runId() or route() option
      this.report({ status: 'error', flowId, event, runId, error });
    }
  }

  private launch(run: Run): void {
    const { entry, runId } = run;
    let result: Promise<unknown>;

    run.started = true;
    this.report({ status: 'running', flowId: entry.flowId, event: entry.event, runId });

    try {
      const scope = (this.options.scope ? this.options.scope() : undefined) || {};

      result = Promise.resolve(this.flows.execute(entry.flowId, run.data, scope, { signal: run.controller.signal, runId }));
    } catch (error) {
      result = Promise.reject(error);
    }

    // `settle` never throws, so this chain never rejects
    result.then(
      (output) => this.settle(run, 'done', output),
      (error) => this.settle(run, 'error', error),
    );
  }

  /** end a run once. A run that was cancelled is already settled, whatever its flow does later is ignored */
  private settle(run: Run, status: 'done' | 'error' | 'cancelled', value: unknown): void {
    if (this.runs.get(run.runId) !== run) return;

    const { entry, runId } = run;
    const { flowId, event } = entry;

    this.runs.delete(runId);
    entry.runs.delete(run);
    this.report(status === 'done' ? { status, flowId, event, runId, output: value } : { status, flowId, event, runId, error: value });

    if (entry.concurrency === 'queue' && run.started) {
      const next = entry.queue.shift();

      if (next) this.launch(next);
    }
  }

  private cancelRuns(entry: Entry, message: string): void {
    const reason = abortError(message);
    const runs = [...entry.runs];

    entry.queue.length = 0;

    for (const run of runs) {
      run.controller.abort(reason);
      this.settle(run, 'cancelled', reason);
    }
  }

  /** tell the status listeners, and `onError` for 'error' and 'invalid'. Never throws */
  private report(status: RunStatus): void {
    for (const listener of [...this.statusListeners]) {
      try {
        listener(status);
      } catch (e) {
        // a status listener must never break the trigger
      }
    }

    if (status.status !== 'error' && status.status !== 'invalid') return;

    try {
      const { flowId, event, runId } = status;

      (this.options.onError || defaultOnError)(status.error, { status: status.status, flowId, event, runId });
    } catch (e) {
      // neither must onError
    }
  }
}
