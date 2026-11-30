/** `domain.verb`: lowercase segments separated by dots, at least two of them */
export const EVENT_NAME_RE = /^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)+$/;

/** the DOM event type is `prefix + name`, e.g. `flows:booking.submit` */
export const DEFAULT_PREFIX = 'flows:';

export function isEventName(name: unknown): name is string {
  return typeof name === 'string' && EVENT_NAME_RE.test(name);
}

export function assertEventName(name: unknown): asserts name is string {
  if (!isEventName(name)) {
    throw new TypeError(`dom-trigger: invalid event name ${JSON.stringify(name)}, expected "domain.verb" (${EVENT_NAME_RE})`);
  }
}

/** `globalThis.document`, undefined on the server. Never read at import time */
export function getDocument(): Document | undefined {
  return typeof document === 'undefined' ? undefined : document;
}
