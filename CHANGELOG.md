# Changelog

## 0.2.0-alpha.0

Additive, nothing that worked in 0.1.0-alpha.0 changes.

- Page-scoped flows: flows that are registered but only listen while a scope holds them.
  - `register(flowId, triggers, { scoped: true })` and `registerModules(modules, { scoped })`, where `scoped` is
    `true` (every flow of the glob) or a selector (only the flows it selects). Scoped flows have `scoped: true`
    in the result of `registerModules`.
  - `trigger.scope(selector)`: the selector is a flow id prefix, an array of flow ids or a predicate. Returns an
    idempotent release function. Scopes are reference-counted per flow; the last release removes the listeners and
    aborts the running and queued runs (status `cancelled`, reason "flow scope released").
  - `stop()` keeps the counts, `start()` attaches only the scoped flows that are held. A scoped flow registered
    while a matching scope is held joins it. `unregister` removes scoped flows too.
- `resolveFlowModules(modules, base?)` is exported (with the `ResolvedFlowModule` type): the `{ flowId, module }`
  entries of an eager `import.meta.glob` record, the helper `registerModules` already used.
- `createEmitter`, `createDomPort`, `Emitter` and `DomPort` accept an `interface` as the event map, not only a
  type alias. New type `EventMapLike`; `EventMap` is unchanged.
- New types: `FlowSelector`, `EventMapLike`, `ResolvedFlowModule`.

## 0.1.0-alpha.0

First alpha. The client twin of `@codeinkit/http-trigger`, for `@codeinkit/flows` `^4.0.0-alpha.1`.

- `DomTrigger`: one delegated listener per `flows:<domain>.<verb>` event type on the document, runs the
  matching UI flow with an `AbortSignal` and a `runId`.
  - `register`, `registerModules` (same flow ids as `flows.registerModules`, optional `registerFlows`), `unregister`.
  - `start` / `stop` (idempotent, restartable, a no-op without a document), `isRunning`, `getTarget`, `onStatus`.
  - Concurrency per (flow, event): `drop` (default), `latest`, `queue`, `parallel`.
  - Optional `input` schema (`safeParse` or `parse`) validates the event's `detail` before the flow runs.
- `createEmitter`: typed `emit`, `emitOnDocument` and `listen`.
- `createDomPort`: a port for flows so UI actions can announce events.
- `isEventName`, `EVENT_NAME_RE`, `DEFAULT_PREFIX`, and the `DomEventMap` type to augment `DocumentEventMap`.
- CommonJS and ES module builds, no runtime dependencies, safe to import on the server.
