/**
 * Type-level tests of 0.2.0. Not run by jest: compiled by `npm run typecheck` (tsconfig.test.json).
 */
import { Flows } from '@codeinkit/flows/core';

import { DomTrigger, createDomPort, createEmitter, resolveFlowModules } from '../src';
import type { DomPort, Emitter, EventMapLike, FlowSelector, ResolvedFlowModule } from '../src';

// an interface, not a type alias: it has no index signature
interface AppEvents {
  'booking.submit': { slot: number };
  'search.query': string;
}

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
const assert = <T extends true>(): T | void => undefined;

export function interfaceEventMap(target: EventTarget): void {
  const emitter: Emitter<AppEvents> = createEmitter<AppEvents>();
  const port: DomPort<AppEvents> = createDomPort<AppEvents>();
  const map: EventMapLike = {} as AppEvents;

  emitter.emit(target, 'booking.submit', { slot: 1 });
  emitter.emitOnDocument('search.query', 'abc');
  emitter.listen(target, 'booking.submit', (detail, event) => {
    assert<Equal<typeof detail, { slot: number }>>();
    assert<Equal<typeof event, CustomEvent<{ slot: number }>>>();
  });
  port.emit('search.query', 'abc');

  // @ts-expect-error unknown event name
  emitter.emit(target, 'booking.unknown', { slot: 1 });
  // @ts-expect-error wrong detail type
  emitter.emit(target, 'booking.submit', { slot: '1' });
  // @ts-expect-error wrong detail type
  port.emit('search.query', 1);
  // @ts-expect-error not an event map
  createEmitter<string>();

  void map;
}

export function scopeTypes(): void {
  const trigger = new DomTrigger(new Flows());

  const events: string[] = trigger.register('a', [{ type: 'dom', event: 'a.run' }], { scoped: true });
  const registered: Array<{ flowId: string; events: string[]; scoped?: boolean }> = trigger.registerModules({}, { scoped: true });
  // the 0.1 result type still fits
  const old: Array<{ flowId: string; events: string[] }> = trigger.registerModules({}, { scoped: 'booking/' });

  trigger.registerModules({}, { scoped: ['a'] as const });
  trigger.registerModules({}, { scoped: (flowId) => flowId.length > 1 });

  const selectors: FlowSelector[] = ['booking/', ['a', 'b'], (flowId: string) => flowId === 'a'];
  const release: () => void = trigger.scope('booking/');

  trigger.scope(['a', 'b'] as const);
  trigger.scope((flowId) => {
    assert<Equal<typeof flowId, string>>();
    return true;
  });

  // @ts-expect-error not a selector
  trigger.scope(1);
  // @ts-expect-error a selector is required
  trigger.scope();
  // @ts-expect-error register takes a boolean
  trigger.register('a', [], { scoped: 'a' });

  const resolved: ResolvedFlowModule[] = resolveFlowModules({}, './flows');
  const first: { flowId: string; module: Record<string, unknown> } = resolveFlowModules({})[0];

  void [events, registered, old, selectors, release, resolved, first];
}
