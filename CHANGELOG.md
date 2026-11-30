# Changelog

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
