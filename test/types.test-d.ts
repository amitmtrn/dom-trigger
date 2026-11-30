/**
 * Type-level tests. Not run by jest: compiled by `npm run typecheck` (tsconfig.test.json).
 * Every `@ts-expect-error` fails the typecheck when the line below it stops being an error.
 */
import { Flows as NodeFlows } from '@codeinkit/flows';
import { Flows as CoreFlows } from '@codeinkit/flows/core';

import { DomTrigger, createDomPort, createEmitter } from '../src';
import type { DomEventMap, FlowsLike, RunStatus, SchemaLike, TriggerDef } from '../src';

type AppEvents = {
  'booking.submit': { slot: number };
  'booking.created': { id: string };
  'search.query': string;
};

declare global {
  interface DocumentEventMap extends DomEventMap<AppEvents> {}
}

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
const assert = <T extends true>(): T | void => undefined;

export function emitterTypes(target: EventTarget): void {
  const { emit, emitOnDocument, listen } = createEmitter<AppEvents>();

  const handled: boolean = emit(target, 'booking.submit', { slot: 1 });
  const onDocument: boolean = emitOnDocument('search.query', 'abc');
  const off: () => void = listen(target, 'booking.created', (detail, event) => {
    assert<Equal<typeof detail, { id: string }>>();
    assert<Equal<typeof event, CustomEvent<{ id: string }>>>();
  });

  // @ts-expect-error unknown event name
  emit(target, 'booking.unknown', { slot: 1 });
  // @ts-expect-error wrong detail type
  emit(target, 'booking.submit', { slot: '1' });
  // @ts-expect-error detail of another event
  emit(target, 'booking.created', { slot: 1 });
  // @ts-expect-error detail is required
  emit(target, 'booking.submit');
  // @ts-expect-error wrong detail type
  emitOnDocument('search.query', 1);
  // @ts-expect-error unknown event name
  listen(target, 'nope.nope', () => undefined);

  void [handled, onDocument, off];
}

export function untypedEmitter(target: EventTarget): void {
  // without an event map any name and any detail are accepted
  createEmitter().emit(target, 'anything.goes', 42);
  createDomPort().emit('anything.goes', { a: 1 });
}

export function portTypes(): void {
  const port = createDomPort<AppEvents>();
  const handled: boolean = port.emit('booking.created', { id: 'b1' });

  // @ts-expect-error unknown event name
  port.emit('booking.deleted', { id: 'b1' });
  // @ts-expect-error wrong detail type
  port.emit('booking.created', { id: 1 });

  void handled;
}

export function documentEventMap(): void {
  document.addEventListener('flows:booking.created', (event) => {
    assert<Equal<typeof event.detail, { id: string }>>();
  });

  assert<Equal<keyof DomEventMap<AppEvents>, 'flows:booking.submit' | 'flows:booking.created' | 'flows:search.query'>>();
  assert<Equal<DomEventMap<{ 'a.b': number }, 'ui:'>, { 'ui:a.b': CustomEvent<number> }>>();
}

export function triggerTypes(): void {
  // both entries of @codeinkit/flows are FlowsLike, and so is anything with execute()
  const core: FlowsLike = new CoreFlows();
  const nodeEntry: FlowsLike = new NodeFlows();
  const minimal: FlowsLike = { execute: async () => ({}) };
  const trigger = new DomTrigger(new CoreFlows(), {
    target: document,
    prefix: 'flows:',
    scope: () => ({ store: {} }),
    onError: (error, info) => {
      assert<Equal<typeof error, unknown>>();
      assert<Equal<typeof info.status, 'error' | 'invalid'>>();
    },
    route: () => undefined,
    runId: () => 'id',
  });

  new DomTrigger(new NodeFlows());
  // @ts-expect-error not a Flows
  new DomTrigger({});
  // @ts-expect-error unknown option
  new DomTrigger(core, { targets: document });

  const triggers: TriggerDef[] = [{ type: 'dom', event: 'booking.submit', concurrency: 'latest' }];
  // @ts-expect-error unknown concurrency
  const bad: TriggerDef = { type: 'dom', event: 'booking.submit', concurrency: 'first' };

  // a zod-like schema: a discriminated safeParse result, or parse only
  const zodLike = {
    safeParse: (v: unknown): { success: true; data: number } | { success: false; error: Error } =>
      typeof v === 'number' ? { success: true, data: v } : { success: false, error: new Error('nan') },
  };
  const schema: SchemaLike = zodLike;
  const parseOnly: SchemaLike = { parse: (v: unknown) => String(v) };

  const events: string[] = trigger.register('booking/submit', triggers, { input: zodLike });
  trigger.register('other', [{ type: 'http', method: 'get' }, { type: 'dom', event: 'a.b' }]);
  // @ts-expect-error not a schema
  trigger.register('other', triggers, { input: { validate: () => true } });

  const registered: Array<{ flowId: string; events: string[] }> = trigger.registerModules({}, { base: './flows', registerFlows: true });
  const stop: () => void = trigger.start();
  const unsubscribe: () => void = trigger.onStatus((status) => {
    assert<Equal<typeof status, RunStatus>>();
    assert<Equal<typeof status.status, 'running' | 'done' | 'error' | 'cancelled' | 'dropped' | 'invalid'>>();
  });
  const running: boolean = trigger.isRunning('booking/submit', 'booking.submit');
  const element: EventTarget | null = trigger.getTarget('id');

  trigger.unregister('booking/submit');
  trigger.stop();

  void [nodeEntry, minimal, bad, schema, parseOnly, events, registered, stop, unsubscribe, running, element];
}
