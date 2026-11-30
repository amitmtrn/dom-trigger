export type Concurrency = 'drop' | 'latest' | 'queue' | 'parallel';

/** one item of a flow module's `triggers` export */
export interface TriggerDef {
  type: 'dom';
  /** event name without the prefix, e.g. `booking.submit` */
  event: string;
  /** what to do with an event that arrives while a run of this trigger is active. Default `'drop'` */
  concurrency?: Concurrency;
}

/** anything zod-like: `safeParse` is preferred, `parse` (throws when invalid) is the fallback */
export interface SchemaLike<T = unknown> {
  safeParse?(value: unknown): { success: boolean; data?: T; error?: unknown };
  parse?(value: unknown): T;
}

export interface ExecuteOptions {
  signal?: AbortSignal;
  runId?: string;
}

/** the part of a `Flows` instance the trigger uses. Both `@codeinkit/flows` and `@codeinkit/flows/core` fit */
export interface FlowsLike {
  execute(name: string, input: any, scope?: any, options?: ExecuteOptions): Promise<unknown>;
  registerModules?(modules: Record<string, unknown>, options?: { base?: string }): string[];
}

/** the data a UI flow starts with */
export interface DomTriggerData<D = unknown> {
  event: string;
  detail: D;
  runId: string;
  source: { flowId: string; route?: string };
}

export type RunStatusName = 'running' | 'done' | 'error' | 'cancelled' | 'dropped' | 'invalid';

export interface RunStatus {
  status: RunStatusName;
  flowId: string;
  event: string;
  runId: string;
  /** the flow's output, on `done` */
  output?: unknown;
  /** the rejection on `error`, the schema error on `invalid`, the abort reason on `cancelled` */
  error?: unknown;
}

export interface RunInfo {
  status: 'error' | 'invalid';
  flowId: string;
  event: string;
  runId: string;
}

export interface DomTriggerOptions {
  /** where to listen. Default: `globalThis.document`, resolved in `start()`; without one `start()` is a no-op (SSR) */
  target?: EventTarget;
  /** default `'flows:'` */
  prefix?: string;
  /** the unsafe scope of each run, default `{}`. Never put ports here, they belong to `new Flows({ ports })` */
  scope?: () => Record<string, unknown> | undefined;
  /** called for `error` and `invalid`. Default: `console.error` */
  onError?: (error: unknown, info: RunInfo) => void;
  /** default: `globalThis.location?.pathname` */
  route?: () => string | undefined;
  /** default: `crypto.randomUUID()` when available */
  runId?: () => string;
}

/** picks flows: a flow id prefix (`'booking/'`), an array of flow ids, or a predicate */
export type FlowSelector = string | ReadonlyArray<string> | ((flowId: string) => boolean);

export interface RegisterOptions {
  /** validates (and may transform) the event's `detail` before the flow runs */
  input?: SchemaLike;
  /** only listen while a `trigger.scope(selector)` that selects this flow is held. Default `false` */
  scoped?: boolean;
}

export interface RegisterModulesOptions {
  /** directory prefix removed from every key, e.g. './flows'. Default: the longest directory common to all keys */
  base?: string;
  /** also call `flows.registerModules(modules, { base })` */
  registerFlows?: boolean;
  /**
   * `true`: every flow of the glob only listens while a `trigger.scope(selector)` holds it.
   * A selector: only the flows it selects are scoped, the others listen as usual. Default `false`
   */
  scoped?: boolean | FlowSelector;
}

export type EventMap = Record<string, unknown>;

/** an event map as a type alias or as an interface (an interface has no index signature, so it is not an `EventMap`) */
export type EventMapLike = object;

/**
 * DOM event types of an event map, to augment `DocumentEventMap`:
 * `declare global { interface DocumentEventMap extends DomEventMap<AppEvents> {} }`
 */
export type DomEventMap<M, P extends string = 'flows:'> = {
  [K in keyof M & string as `${P}${K}`]: CustomEvent<M[K]>;
};
