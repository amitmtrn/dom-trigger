# @codeinkit/dom-trigger

DOM CustomEvent trigger for [@codeinkit/flows](https://github.com/CodeInKit/flows): components dispatch
`flows:domain.verb` events, and a UI flow runs.

It is the client twin of `@codeinkit/http-trigger`. On the server an HTTP request starts a flow; in the
browser a DOM event does:

```
<button> ── dispatches "flows:booking.submit" ──▶ bubbles to document ──▶ DomTrigger ──▶ flows.execute('booking/submit', …)
```

- Components know nothing about flows. They dispatch an event from their own element and are done.
- One delegated listener per event type on `document`, however many components there are.
- Every run gets an `AbortSignal` and a `runId`, so searches can be cancelled and runs can be traced.
- Framework-agnostic (no React), safe to import on the server, no runtime dependencies.

> Alpha. The API may still change before `0.1.0`.

## Install

```sh
npm i @codeinkit/dom-trigger@next @codeinkit/flows@next
```

`@codeinkit/flows` `^4.0.0-alpha.1` is a peer dependency.

## Quick start

```ts
// main.tsx
import { Flows } from '@codeinkit/flows/core'; // the browser entry
import { DomTrigger, createDomPort } from '@codeinkit/dom-trigger';

const flows = new Flows({ ports: { dom: createDomPort(), api } });
const trigger = new DomTrigger(flows);

// registers the flows and their dom triggers in one go
trigger.registerModules(import.meta.glob('./flows/**/*.ts', { eager: true }), {
  base: './flows',
  registerFlows: true,
});

const stop = trigger.start();

import.meta.hot?.dispose(stop); // HMR: no listener of the old module is left behind
```

```ts
// flows/booking/submit.ts  ->  flow id "booking/submit"
import { z } from 'zod';

export const triggers = [{ type: 'dom', event: 'booking.submit' }];

export const input = z.object({ slot: z.number() }); // optional, validates event.detail

export default [
  async (data, unsafe, ctx) => {
    const booking = await unsafe.api.createBooking(data.detail, { signal: ctx.signal });
    return { booking };
  },
  (data, unsafe) => {
    unsafe.dom.emit('booking.created', { id: data.booking.id });
    return {};
  },
];
```

```tsx
// any component, any framework
import { emit } from './events';

<button onClick={(e) => emit(e.currentTarget, 'booking.submit', { slot: 3 })}>Book</button>;
```

## Event naming

The contract between components and flows is the event name:

- A name is `domain.verb`: lowercase segments (`a-z`, `0-9`, `-`, starting with a letter) separated by dots,
  at least two of them. `booking.submit`, `search-box.query` and `booking.slot.pick` are valid;
  `submit` and `Booking.Submit` are not. `isEventName(name)` and `EVENT_NAME_RE` check it.
- The DOM event type is the prefix plus the name: `flows:booking.submit`. The prefix is an option (default `'flows:'`).
- Invalid names throw when a trigger is registered and when an event is emitted.
- By convention (not validated), **commands** are in the present tense and ask for something
  (`booking.submit`), and **announcements** are in the past tense and say that something happened
  (`booking.created`). Components dispatch commands; flows dispatch announcements.

## Flow files

A flow module exports its actions as `default`, and optionally `triggers` and `input`, the same shape
the http trigger reads:

```ts
export const triggers = [
  { type: 'http', method: 'post', path: '/search' },          // ignored by DomTrigger
  { type: 'dom', event: 'search.query', concurrency: 'latest' },
];
export const input = schema; // anything with safeParse(v) => { success, data?, error? }, or with parse(v)
export default [/* actions */];
```

The first action receives:

```ts
{
  event: 'search.query',
  detail: /* event.detail, or the parsed data of `input` */,
  runId: '…',
  source: { flowId: 'search/query', route: '/rooms' }, // route: location.pathname
}
```

`detail` must be JSON-serializable, flows clones it between actions. There are no DOM nodes in the data;
when something outside of the flow needs the element, `trigger.getTarget(runId)` returns the event's
original target while the run is active.

When `input` fails, the flow does not run: the status is `invalid` and `onError` is called.

Without a glob, register by hand:

```ts
flows.register('booking/submit', actions);
trigger.register('booking/submit', [{ type: 'dom', event: 'booking.submit' }], { input: schema });
```

Several flows may listen to the same event, each of them runs. Registering the same flow twice for one
event throws.

## Page-scoped flows

Some flows should listen only while their page is mounted. Register them as *scoped*: the trigger knows
them, but they do not listen until somebody holds a scope that selects them.

```ts
// main.tsx: flows under booking/ are scoped, every other flow listens from start() on
trigger.registerModules(import.meta.glob('./flows/**/*.ts', { eager: true }), {
  base: './flows',
  registerFlows: true,
  scoped: 'booking/', // true (all of them) | a flow id prefix | an array of flow ids | (flowId) => boolean
});
trigger.start();
```

```ts
// when the booking page mounts
const release = trigger.scope('booking/'); // a flow id prefix | an array of flow ids | (flowId) => boolean

// when it unmounts
release();
```

- `scope(selector)` only ever touches scoped flows. A flow that is not scoped listens from `start()`
  to `stop()` whatever scopes come and go.
- Scopes are counted per flow. With two overlapping holders (two components, or StrictMode's mount,
  unmount, mount) the listeners stay until the last one releases. The selectors do not have to be equal:
  `scope('booking/')` and `scope(['booking/submit'])` both hold `booking/submit`.
- The last release removes the listeners of those flows and aborts their running and queued runs:
  status `cancelled`, reason `AbortError` "flow scope released", exactly like `unregister`. The flows
  stay registered and can be acquired again.
- `release` is idempotent, calling it again does nothing.
- `stop()` aborts the runs but keeps the counts: `start()` attaches the scoped flows that are held at
  that moment, and only those. Acquiring and releasing while stopped (or before the first `start()`) works.
- A scoped flow that is registered while a scope that selects it is held (a lazy chunk) joins that scope
  and listens right away.
- `unregister(flowId)` removes a scoped flow for good, held or not.
- Concurrency, `input`, `onStatus`, `isRunning` and `getTarget` work as for any other flow.

By hand, without a glob:

```ts
trigger.register('booking/submit', [{ type: 'dom', event: 'booking.submit' }], { input: schema, scoped: true });
```

In React the whole integration is one effect, see [React StrictMode](#react-strictmode).

> `trigger.scope(selector)` is not the `scope` *option* of the constructor, which is the unsafe scope
> object each run receives.

### `resolveFlowModules`

The helper `registerModules` uses to turn an eager `import.meta.glob` record into flow ids is exported,
for code that needs the same ids (its own grouping, lazy registration, tooling):

```ts
import { resolveFlowModules } from '@codeinkit/dom-trigger';

const entries = resolveFlowModules(import.meta.glob('./flows/**/*.ts', { eager: true }), './flows');
// [{ flowId: 'booking/submit', module: { default, triggers?, input? } }, …]

for (const { flowId, module } of entries) {
  if (Array.isArray(module.triggers)) trigger.register(flowId, module.triggers, { input: module.input, scoped: isPage(flowId) });
}
```

It computes the ids exactly like `flows.registerModules` (without `base`: relative to the longest directory
common to all keys), skips modules without an array `default`, and throws for a lazy (not eager) glob.

## Concurrency

What happens to an event that arrives while a run of the same flow for the same event is active:

| `concurrency`      | behaviour                                                              | use for                       |
| ------------------ | ---------------------------------------------------------------------- | ----------------------------- |
| `'drop'` (default) | the new event is ignored, status `dropped`                             | commands: a double click      |
| `'latest'`         | the previous run is aborted (status `cancelled`), the new one starts   | searches, autocomplete        |
| `'queue'`          | runs one after another, in order                                       | ordered writes                |
| `'parallel'`       | every event runs at once                                               | independent work, analytics   |

Concurrency is per (flow, event) pair: other events of the same flow, and other flows on the same event,
are not affected.

## Cancellation

Every run has its own `AbortController`. Its signal is `ctx.signal` in every action, and flows checks it
before every action, so a cancelled flow never continues with its next action.

A run is cancelled when a newer event replaces it (`latest`), when its flow is unregistered, when the
last scope of a [scoped flow](#page-scoped-flows) is released, and on `stop()`. The abort reason is an `Error` named `AbortError` with the code `ABORT_ERR`. A cancelled run
gets the status `cancelled` at once and never reaches `onError`; whatever its flow still returns is ignored.

To stop the work that is already under way, pass the signal on:

```ts
export default [
  async (data, unsafe, ctx) => {
    const res = await fetch(`/api/search?q=${encodeURIComponent(data.detail)}`, { signal: ctx.signal });
    return { results: await res.json() };
  },
];
```

`withTimeout` and `withRetry` of [`@codeinkit/flows-hoa`](https://github.com/amitmtrn/flows-hoa) honour
`ctx.signal`: the wrapped action gets a signal that aborts on timeout and when the trigger cancels the
run, and a retry does not start another attempt after an abort.

```ts
import { withTimeout } from '@codeinkit/flows-hoa';

export default [withTimeout(search, { ms: 5000 })];
```

## Status

`onStatus` tells you about every run, which is all a store needs to show spinners and errors:

```ts
const unsubscribe = trigger.onStatus(({ status, flowId, event, runId, output, error }) => {
  store.setState((s) => ({ runs: { ...s.runs, [event]: { status, error } } }));
});
```

| status      | meaning                                               | extra    |
| ----------- | ----------------------------------------------------- | -------- |
| `running`   | the flow started                                      |          |
| `done`      | the flow resolved                                     | `output` |
| `error`     | the flow rejected. `onError` is called too            | `error`  |
| `cancelled` | the run was aborted (also runs still waiting in a queue) | `error`: the abort reason |
| `dropped`   | ignored because of `concurrency: 'drop'`              |          |
| `invalid`   | `input` rejected the detail. `onError` is called too  | `error`  |

A listener that throws never breaks the trigger. `trigger.isRunning(flowId?, event?)` answers without a subscription.

## Options

```ts
new DomTrigger(flows, {
  target,   // where to listen. Default: document, resolved in start()
  prefix,   // default 'flows:'
  scope,    // () => the unsafe scope of each run, default {}. Never put ports here, they belong to new Flows({ ports })
  onError,  // (error, { status, flowId, event, runId }) => void, for 'error' and 'invalid'. Default: console.error
  route,    // () => string | undefined, default: location.pathname
  runId,    // () => string, default: crypto.randomUUID() when available
});
```

`flows` is anything with `execute(name, input, scope, { signal, runId })`: the `@codeinkit/flows/core`
entry, the Node entry, or a test double.

| method | |
| --- | --- |
| `register(flowId, triggers, { input, scoped }?)` | add the dom triggers of a registered flow. Returns its event names. `scoped: true`: it listens only while a scope holds it |
| `registerModules(modules, { base, registerFlows, scoped }?)` | the same for an eager glob, with the flow ids of `flows.registerModules`. Returns `[{ flowId, events }]`, with `scoped: true` on the scoped ones. `scoped`: `true` or a selector |
| `scope(selector)` | hold the scoped flows of a prefix, an array of flow ids or a predicate. Returns the idempotent release function, see [Page-scoped flows](#page-scoped-flows) |
| `unregister(flowId)` | remove its triggers (scoped ones too), abort its runs |
| `start()` | start listening. Returns `stop`. Calling it twice does not subscribe twice |
| `stop()` | remove the listeners, abort every run. `start()` works again afterwards |
| `isRunning(flowId?, event?)` | is a run active? |
| `getTarget(runId)` | the event's original target while the run is active, else `null` |
| `onStatus(listener)` | subscribe to run statuses. Returns the unsubscribe function |

## Dispatching events

`createEmitter` is a typed wrapper around `dispatchEvent(new CustomEvent(...))`:

```ts
// events.ts
import { createEmitter } from '@codeinkit/dom-trigger';

export type AppEvents = {
  'booking.submit': { slot: number };
  'booking.created': { id: string };
  'search.query': string;
};

export const { emit, emitOnDocument, listen } = createEmitter<AppEvents>();
```

```ts
emit(button, 'booking.submit', { slot: 3 });   // from an element, bubbles to the document
emitOnDocument('search.query', 'sea view');    // when there is no element at hand
emit(button, 'booking.submit', { slot: '3' }); // type error
emit(button, 'booking.sumbit', { slot: 3 });   // type error

const off = listen(document, 'booking.created', ({ id }) => navigate(`/bookings/${id}`));
```

The event map may be a type alias or an `interface`.

Events are `bubbles: true, composed: true, cancelable: true`, so they cross shadow roots. A DomTrigger
that handles an event calls `preventDefault()` on it, which is how `emit` knows: it returns `true` when
a trigger handled the event and `false` when nobody did (a typo, or a trigger that is not started).

You do not need the helper. This is the whole protocol:

```ts
el.dispatchEvent(new CustomEvent('flows:booking.submit', { detail: { slot: 3 }, bubbles: true, composed: true, cancelable: true }));
```

### The DomTrigger port

Flows announce what happened through a port, so actions stay free of globals:

```ts
import { createDomPort } from '@codeinkit/dom-trigger';

const flows = new Flows({ ports: { dom: createDomPort<AppEvents>() } });

// in an action
unsafe.dom.emit('booking.created', { id: booking.id });
```

It dispatches on the document (or on `createDomPort({ target })`). Components hear it with `listen`, and
an announcement is an event like any other, so another flow can have a trigger for it.

### Typing `addEventListener`

`DomEventMap` turns an event map into DOM event types, to augment `DocumentEventMap`:

```ts
import type { DomEventMap } from '@codeinkit/dom-trigger';
import type { AppEvents } from './events';

declare global {
  interface DocumentEventMap extends DomEventMap<AppEvents> {}
  // the same as writing each of them:
  // interface DocumentEventMap { 'flows:booking.created': CustomEvent<{ id: string }> }
}

document.addEventListener('flows:booking.created', (e) => e.detail.id); // typed
```

## SSR

Importing the package touches no browser global, and nothing happens until you call something:

- `start()` without a document does nothing and returns a no-op teardown.
- `emitOnDocument()` and `createDomPort().emit()` return `false` without a document.
- `register`, `registerModules`, `scope` and `resolveFlowModules` work anywhere.

So the same `main` module can run on the server and in the browser.

## React StrictMode

Start the trigger outside of React, once, next to `createRoot` (see the quick start). In development
StrictMode mounts, unmounts and mounts every component again, and a trigger started in an effect would
abort its running flows on that first unmount.

If it has to live in a component, return the teardown and it stays correct, `start()` works again after `stop()`:

```ts
useEffect(() => trigger.start(), []);
```

[Page-scoped flows](#page-scoped-flows) are safe in an effect as they are: scopes are counted and the
release is idempotent, so a page-level wrapper is three lines.

```tsx
export function FlowScope({ prefix, children }: { prefix: string; children: ReactNode }) {
  useEffect(() => trigger.scope(prefix), [prefix]);
  return <>{children}</>;
}
```

In StrictMode the effect runs, is cleaned up and runs again, synchronously: the scope is released and
taken again before any event can arrive. A flow that was already running at that moment (only possible
when no other holder exists) is cancelled by that release, as it would be by a real unmount.

## License

MIT
