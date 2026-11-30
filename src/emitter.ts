import { DEFAULT_PREFIX, assertEventName, getDocument } from './names.js';
import type { EventMap, EventMapLike } from './types.js';

/** the CustomEvent constructor of the target's own realm (iframes), else the global one, else none (SSR) */
function customEventCtor(target: EventTarget): typeof CustomEvent | undefined {
  const t = target as { ownerDocument?: Document | null; defaultView?: unknown; window?: unknown };
  const view = (t.ownerDocument ? t.ownerDocument.defaultView : t.defaultView) || (t.window === t ? t : undefined);
  const ctor = (view as { CustomEvent?: unknown } | undefined)?.CustomEvent ?? (globalThis as { CustomEvent?: unknown }).CustomEvent;

  return typeof ctor === 'function' ? (ctor as typeof CustomEvent) : undefined;
}

/** true when a DomTrigger handled the event (it called `preventDefault()`) */
function dispatch(target: EventTarget | undefined, prefix: string, name: string, detail: unknown): boolean {
  assertEventName(name);

  const Ctor = target && customEventCtor(target);

  if (!target || !Ctor) return false;

  return !target.dispatchEvent(new Ctor(prefix + name, { detail, bubbles: true, composed: true, cancelable: true }));
}

export interface Emitter<M extends EventMapLike> {
  /** dispatch `prefix + name` on `target`, bubbling up to the document. True when a DomTrigger handled it */
  emit<K extends keyof M & string>(target: EventTarget, name: K, detail: M[K]): boolean;
  /** same on the document. False, without throwing, when there is no document (SSR) */
  emitOnDocument<K extends keyof M & string>(name: K, detail: M[K]): boolean;
  /** listen to an announcement on `target`. Returns the teardown */
  listen<K extends keyof M & string>(target: EventTarget, name: K, fn: (detail: M[K], event: CustomEvent<M[K]>) => void): () => void;
}

export function createEmitter<M extends EventMapLike = EventMap>(opts: { prefix?: string } = {}): Emitter<M> {
  const prefix = opts.prefix ?? DEFAULT_PREFIX;

  return {
    emit: (target, name, detail) => dispatch(target, prefix, name, detail),
    emitOnDocument: (name, detail) => dispatch(getDocument(), prefix, name, detail),
    listen(target, name, fn) {
      assertEventName(name);

      const type = prefix + name;
      const listener = (event: Event): void => fn((event as CustomEvent).detail, event as CustomEvent);

      target.addEventListener(type, listener);
      return () => target.removeEventListener(type, listener);
    },
  };
}

export interface DomPort<M extends EventMapLike> {
  emit<K extends keyof M & string>(name: K, detail: M[K]): boolean;
}

/**
 * A port for `new Flows({ ports: { dom: createDomPort() } })`, so UI actions can announce what
 * happened: `unsafe.dom.emit('booking.created', { id })`. Dispatches on `target` (default: the
 * document, resolved on every emit). The target lives in the closure, so freezing the port is safe.
 */
export function createDomPort<M extends EventMapLike = EventMap>(opts: { target?: EventTarget; prefix?: string } = {}): DomPort<M> {
  const prefix = opts.prefix ?? DEFAULT_PREFIX;

  return {
    emit: (name, detail) => dispatch(opts.target ?? getDocument(), prefix, name, detail),
  };
}
