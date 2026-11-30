import type { ActionContext } from '@codeinkit/flows/core';

import { DomTrigger, resolveFlowModules } from '../src';
import { abortableDelay, deferred, fire, setup, signalOf, tick } from './helpers';

const dom = (event: string, concurrency?: string) => [{ type: 'dom', event, concurrency }];

/** a flow that runs until its signal aborts */
const hanging = () => [(_data: unknown, _unsafe: unknown, ctx?: ActionContext) => abortableDelay(60_000, signalOf(ctx)).then(() => ({}))];

describe('scoped flows', () => {
  let add: jest.SpyInstance;
  let remove: jest.SpyInstance;

  const types = (spy: jest.SpyInstance) => spy.mock.calls.map((call) => call[0]).filter((type: string) => type.startsWith('flows:'));

  beforeEach(() => {
    add = jest.spyOn(document, 'addEventListener');
    remove = jest.spyOn(document, 'removeEventListener');
  });

  afterEach(() => {
    add.mockRestore();
    remove.mockRestore();
  });

  it('does not listen before a scope is acquired', async () => {
    const { flows, trigger, names } = setup();
    const action = jest.fn(() => ({}));

    flows.register('booking/submit', [action]);

    expect(trigger.register('booking/submit', dom('booking.submit'), { scoped: true })).toEqual(['booking.submit']);

    trigger.start();

    expect(types(add)).toEqual([]);
    expect(fire('booking.submit')).toBe(false);
    await tick();

    expect(action).not.toHaveBeenCalled();
    expect(names()).toEqual([]);
  });

  it('starts the flow on events once a scope is acquired, and stops on release', async () => {
    const { flows, trigger, statuses, names } = setup();
    const action = jest.fn(() => ({ ok: true }));

    flows.register('booking/submit', [action]);
    trigger.register('booking/submit', dom('booking.submit'), { scoped: true });
    trigger.start();

    const release = trigger.scope('booking/');

    expect(types(add)).toEqual(['flows:booking.submit']);
    expect(fire('booking.submit', { slot: 1 })).toBe(true);
    await tick();

    expect(action).toHaveBeenCalledTimes(1);
    expect(names()).toEqual(['running', 'done']);
    expect(statuses[1]).toMatchObject({ flowId: 'booking/submit', event: 'booking.submit', output: expect.objectContaining({ ok: true }) });

    release();

    expect(types(remove)).toEqual(['flows:booking.submit']);
    expect(fire('booking.submit')).toBe(false);
    await tick();

    expect(action).toHaveBeenCalledTimes(1);
  });

  it('can be acquired again after the last release', async () => {
    const { flows, trigger, names } = setup();

    flows.register('a', [() => ({})]);
    trigger.register('a', dom('a.run'), { scoped: true });
    trigger.start();

    trigger.scope('a')();
    const release = trigger.scope('a');

    expect(fire('a.run')).toBe(true);
    await tick();
    release();

    expect(fire('a.run')).toBe(false);
    expect(names()).toEqual(['running', 'done']);
  });

  it('keeps listening until the last of two overlapping holders releases', async () => {
    const { flows, trigger, statuses, names } = setup();

    flows.register('booking/submit', hanging());
    trigger.register('booking/submit', dom('booking.submit'), { scoped: true });
    trigger.start();

    // React StrictMode: mount, unmount, mount. And a second component
    const first = trigger.scope('booking/');
    const second = trigger.scope('booking/');

    expect(types(add)).toEqual(['flows:booking.submit']);

    fire('booking.submit');
    first();

    expect(names()).toEqual(['running']);
    expect(trigger.isRunning('booking/submit')).toBe(true);
    expect(types(remove)).toEqual([]);

    const third = trigger.scope(['booking/submit']);

    second();

    expect(names()).toEqual(['running']);

    third();

    expect(names()).toEqual(['running', 'cancelled']);
    expect(statuses[1].error).toMatchObject({ name: 'AbortError', message: 'flow scope released' });
    expect(trigger.isRunning()).toBe(false);
    expect(fire('booking.submit')).toBe(false);
  });

  it('aborts the running and the queued runs on the last release', async () => {
    const { flows, trigger, statuses, names, onError } = setup();
    const signals: AbortSignal[] = [];

    flows.register('q', [
      (_data: unknown, _unsafe: unknown, ctx?: ActionContext) => {
        signals.push(signalOf(ctx));
        return abortableDelay(60_000, signalOf(ctx)).then(() => ({}));
      },
    ]);
    trigger.register('q', dom('q.run', 'queue'), { scoped: true });
    trigger.start();

    const release = trigger.scope('q');

    fire('q.run');
    fire('q.run');
    fire('q.run');

    expect(names()).toEqual(['running']);
    expect(trigger.isRunning('q', 'q.run')).toBe(true);

    release();

    // the queued ones never start
    expect(names()).toEqual(['running', 'cancelled', 'cancelled', 'cancelled']);
    expect(new Set(statuses.map((s) => s.runId)).size).toBe(3);
    expect(signals).toHaveLength(1);
    expect(signals[0].aborted).toBe(true);
    expect(trigger.isRunning()).toBe(false);

    await tick();

    // the flow's own rejection after the abort is ignored: no `error`, no onError
    expect(names()).toEqual(['running', 'cancelled', 'cancelled', 'cancelled']);
    expect(onError).not.toHaveBeenCalled();
    expect(signals).toHaveLength(1);
  });

  it.each(['drop', 'latest', 'queue', 'parallel'])('keeps the %s concurrency mode while held', async (concurrency) => {
    const { flows, trigger, names } = setup();

    flows.register('c', hanging());
    trigger.register('c', dom('c.run', concurrency), { scoped: true });
    trigger.start();

    const release = trigger.scope('c');

    fire('c.run');
    fire('c.run');

    expect(names()).toEqual(
      {
        drop: ['running', 'dropped'],
        latest: ['running', 'cancelled', 'running'],
        queue: ['running'],
        parallel: ['running', 'running'],
      }[concurrency],
    );

    release();
    await tick();

    expect(trigger.isRunning()).toBe(false);
    expect(names().filter((name) => name === 'running').length).toBe(concurrency === 'queue' || concurrency === 'drop' ? 1 : 2);
    expect(names()).not.toContain('error');
  });

  it('has an idempotent release', async () => {
    const { flows, trigger, names } = setup();

    flows.register('a', hanging());
    trigger.register('a', dom('a.run'), { scoped: true });
    trigger.start();

    const first = trigger.scope('a');
    const second = trigger.scope('a');

    fire('a.run');
    first();
    first();
    first();

    // the second holder is still there: releasing the first one three times counted once
    expect(names()).toEqual(['running']);
    expect(fire('a.run')).toBe(true);

    second();
    second();

    expect(names()).toEqual(['running', 'dropped', 'cancelled']);

    const third = trigger.scope('a');

    expect(fire('a.run')).toBe(true);
    second();
    first();
    expect(trigger.isRunning('a')).toBe(true);
    third();
    expect(trigger.isRunning('a')).toBe(false);
  });

  describe('selectors', () => {
    const scopedSetup = () => {
      const s = setup();
      const ids = ['booking/submit', 'booking/cancel', 'search/query', 'bookings'];

      for (const id of ids) {
        s.flows.register(id, [() => ({})]);
        s.trigger.register(id, dom(`${id.replace('/', '.')}${id.includes('/') ? '' : '.run'}`), { scoped: true });
      }
      s.trigger.start();

      const listening = () => ['booking.submit', 'booking.cancel', 'search.query', 'bookings.run'].filter((event) => fire(event));

      return { ...s, listening };
    };

    it('selects by flow id prefix', () => {
      const { trigger, listening } = scopedSetup();
      const release = trigger.scope('booking/');

      expect(listening()).toEqual(['booking.submit', 'booking.cancel']);

      const wide = trigger.scope('booking');

      expect(listening()).toEqual(['booking.submit', 'booking.cancel', 'bookings.run']);

      release();
      wide();

      expect(listening()).toEqual([]);
    });

    it('selects every scoped flow with an empty prefix', () => {
      const { trigger, listening } = scopedSetup();
      const release = trigger.scope('');

      expect(listening()).toHaveLength(4);
      release();
      expect(listening()).toEqual([]);
    });

    it('selects by an array of flow ids, ignoring unknown ids', () => {
      const { trigger, listening } = scopedSetup();
      const release = trigger.scope(['search/query', 'booking/cancel', 'nope', 'booking']);

      expect(listening()).toEqual(['booking.cancel', 'search.query']);
      release();
      expect(listening()).toEqual([]);
    });

    it('selects by a predicate', () => {
      const { trigger, listening } = scopedSetup();
      const predicate = jest.fn((flowId: string) => flowId.endsWith('/submit') || flowId === 'bookings');
      const release = trigger.scope(predicate);

      expect(predicate).toHaveBeenCalledWith('search/query');
      expect(listening()).toEqual(['booking.submit', 'bookings.run']);
      release();
      expect(listening()).toEqual([]);
    });

    it('counts per flow when different selectors overlap', () => {
      const { trigger, listening } = scopedSetup();
      const prefix = trigger.scope('booking/');
      const list = trigger.scope(['booking/submit', 'search/query']);

      expect(listening()).toEqual(['booking.submit', 'booking.cancel', 'search.query']);

      prefix();

      expect(listening()).toEqual(['booking.submit', 'search.query']);

      list();

      expect(listening()).toEqual([]);
    });

    it('rejects an invalid selector, and changes nothing when a predicate throws', () => {
      const { trigger, listening } = scopedSetup();

      for (const bad of [undefined, null, 1, {}, ['a', 1]]) {
        expect(() => trigger.scope(bad as never)).toThrow('dom-trigger: the scope selector must be a flow id prefix, an array of flow ids or a function');
      }
      expect(() =>
        trigger.scope((flowId) => {
          if (flowId === 'search/query') throw new Error('boom');
          return true;
        }),
      ).toThrow('boom');
      expect(listening()).toEqual([]);
    });
  });

  it('never touches flows that are not scoped', async () => {
    const { flows, trigger, names } = setup();

    flows.register('booking/always', hanging());
    flows.register('booking/page', hanging());
    trigger.register('booking/always', dom('booking.submit'));
    trigger.register('booking/page', dom('booking.submit'), { scoped: true });
    trigger.start();

    expect(types(add)).toEqual(['flows:booking.submit']);

    fire('booking.submit');

    expect(names()).toEqual(['running']);

    const release = trigger.scope('booking/');

    fire('booking.submit');

    expect(names()).toEqual(['running', 'dropped', 'running']);

    release();

    // the shared listener stays for the flow that is not scoped, and its run goes on
    expect(types(remove)).toEqual([]);
    expect(names()).toEqual(['running', 'dropped', 'running', 'cancelled']);
    expect(trigger.isRunning('booking/always')).toBe(true);
    expect(trigger.isRunning('booking/page')).toBe(false);
    expect(fire('booking.submit')).toBe(true);
  });

  describe('with stop and start', () => {
    it('keeps the scope counts while stopped, start re-attaches only the held flows', async () => {
      const { flows, trigger, names } = setup();
      const held = jest.fn(() => ({}));
      const free = jest.fn(() => ({}));

      flows.register('held', [held]);
      flows.register('free', [free]);
      trigger.register('held', dom('held.run'), { scoped: true });
      trigger.register('free', dom('free.run'), { scoped: true });
      trigger.start();

      const first = trigger.scope('held');
      const second = trigger.scope('held');

      trigger.stop();

      expect(fire('held.run')).toBe(false);

      add.mockClear();
      trigger.start();

      expect(types(add)).toEqual(['flows:held.run']);
      expect(fire('held.run')).toBe(true);
      expect(fire('free.run')).toBe(false);
      await tick();

      expect(held).toHaveBeenCalledTimes(1);
      expect(free).not.toHaveBeenCalled();

      // both holders survived the stop: one release is not enough
      first();
      expect(fire('held.run')).toBe(true);
      await tick();
      second();
      expect(fire('held.run')).toBe(false);
      await tick();

      expect(names()).toEqual(['running', 'done', 'running', 'done']);
    });

    it('cancels the runs of held flows on stop, without releasing the scope', async () => {
      const { flows, trigger, statuses, names } = setup();

      flows.register('a', hanging());
      trigger.register('a', dom('a.run'), { scoped: true });
      trigger.start();

      const release = trigger.scope('a');

      fire('a.run');
      trigger.stop();

      expect(names()).toEqual(['running', 'cancelled']);
      expect(statuses[1].error).toMatchObject({ message: 'dom-trigger stopped' });

      trigger.start();

      expect(fire('a.run')).toBe(true);

      release();

      expect(names()).toEqual(['running', 'cancelled', 'running', 'cancelled']);
    });

    it('acquires and releases while stopped', async () => {
      const { flows, trigger } = setup();
      const action = jest.fn(() => ({}));

      flows.register('a', [action]);
      flows.register('b', [action]);
      trigger.register('a', dom('a.run'), { scoped: true });
      trigger.register('b', dom('b.run'), { scoped: true });

      // before the first start
      const a = trigger.scope('a');
      const b = trigger.scope('b');

      expect(types(add)).toEqual([]);

      b();
      trigger.start();

      expect(types(add)).toEqual(['flows:a.run']);

      trigger.stop();
      a();
      trigger.start();

      expect(fire('a.run')).toBe(false);
      expect(fire('b.run')).toBe(false);
      await tick();

      expect(action).not.toHaveBeenCalled();
    });

    it('does not start a run that a release while stopped would have to abort', async () => {
      const { flows, trigger, names } = setup();

      flows.register('a', hanging());
      trigger.register('a', dom('a.run', 'queue'), { scoped: true });
      trigger.start();

      const release = trigger.scope('a');

      fire('a.run');
      fire('a.run');
      trigger.stop();
      release();
      await tick();

      expect(names()).toEqual(['running', 'cancelled', 'cancelled']);
    });
  });

  describe('registration', () => {
    it('lets a scoped flow that is registered later join the scopes that select it', async () => {
      const { flows, trigger, names } = setup();

      trigger.start();

      const prefix = trigger.scope('booking/');
      const other = trigger.scope('search/');
      const list = trigger.scope(['booking/late']);

      flows.register('booking/late', hanging());
      trigger.register('booking/late', dom('booking.late'), { scoped: true });

      expect(fire('booking.late')).toBe(true);

      other();
      prefix();

      expect(names()).toEqual(['running']);

      list();

      expect(names()).toEqual(['running', 'cancelled']);
      expect(fire('booking.late')).toBe(false);
    });

    it('does not let a released scope hold a flow that is registered later', () => {
      const { flows, trigger } = setup();

      trigger.start();
      trigger.scope('a')();
      flows.register('a', [() => ({})]);
      trigger.register('a', dom('a.run'), { scoped: true });

      expect(fire('a.run')).toBe(false);
    });

    it('adds more scoped triggers to a flow, held or not', () => {
      const { flows, trigger } = setup();

      flows.register('a', [() => ({})]);
      trigger.register('a', dom('a.one'), { scoped: true });
      trigger.register('a', dom('a.two'), { scoped: true });
      trigger.start();

      const release = trigger.scope('a');

      trigger.register('a', dom('a.three'), { scoped: true });

      expect(['a.one', 'a.two', 'a.three'].map((event) => fire(event))).toEqual([true, true, true]);

      release();

      expect(['a.one', 'a.two', 'a.three'].map((event) => fire(event))).toEqual([false, false, false]);
    });

    it('releases only the scoped triggers of a flow that also has triggers that are not scoped', () => {
      const { flows, trigger } = setup();

      flows.register('a', [() => ({})]);
      trigger.register('a', dom('a.always'));
      trigger.register('a', dom('a.page'), { scoped: true });
      trigger.start();

      const release = trigger.scope('a');

      expect([fire('a.always'), fire('a.page')]).toEqual([true, true]);

      release();

      expect([fire('a.always'), fire('a.page')]).toEqual([true, false]);
    });

    it('throws for an event the flow already has, scoped or not, held or not', () => {
      const { trigger } = setup();
      const message = 'dom-trigger: flow "a" already listens to "a.run"';

      trigger.register('a', dom('a.run'), { scoped: true });

      expect(() => trigger.register('a', dom('a.run'), { scoped: true })).toThrow(message);
      expect(() => trigger.register('a', dom('a.run'))).toThrow(message);

      trigger.scope('a');

      expect(() => trigger.register('a', dom('a.run'), { scoped: true })).toThrow(message);

      trigger.register('b', dom('b.run'));

      expect(() => trigger.register('b', dom('b.run'), { scoped: true })).toThrow('dom-trigger: flow "b" already listens to "b.run"');
    });

    it('validates scoped triggers and their input on register, not on acquire', () => {
      const { trigger } = setup();

      expect(() => trigger.register('a', dom('Bad Name'), { scoped: true })).toThrow(TypeError);
      expect(() => trigger.register('a', dom('a.run', 'first'), { scoped: true })).toThrow('invalid concurrency');
      expect(() => trigger.register('a', dom('a.run'), { scoped: true, input: {} as never })).toThrow('must have a safeParse() or a parse() method');
      expect(trigger.register('a', [{ type: 'http' }], { scoped: true })).toEqual([]);
    });

    it('validates the detail of a scoped flow with its input', async () => {
      const { flows, trigger, names, onError } = setup();
      const action = jest.fn(() => ({}));
      const input = { parse: (value: unknown) => ({ n: Number((value as { n: string }).n) }) };
      const strict = {
        safeParse: (value: unknown) => (typeof value === 'number' ? { success: true, data: value } : { success: false, error: new Error('nan') }),
      };

      flows.register('a', [action]);
      flows.register('b', [action]);
      trigger.register('a', dom('a.run'), { scoped: true, input });
      trigger.register('b', dom('b.run'), { scoped: true, input: strict });
      trigger.start();
      trigger.scope(() => true);

      fire('a.run', { n: '4' });
      fire('b.run', 'x');
      await tick();

      expect(names()).toEqual(['running', 'invalid', 'done']);
      expect(action).toHaveBeenCalledTimes(1);
      expect((action.mock.calls[0] as unknown[])[0]).toMatchObject({ detail: { n: 4 }, source: { flowId: 'a' } });
      expect(onError).toHaveBeenCalledTimes(1);
    });

    it('unregisters a scoped flow for good, whatever scope is held', async () => {
      const { flows, trigger, statuses, names } = setup();

      flows.register('a', hanging());
      trigger.register('a', dom('a.run'), { scoped: true });
      trigger.start();

      const release = trigger.scope('a');

      fire('a.run');
      trigger.unregister('a');

      expect(names()).toEqual(['running', 'cancelled']);
      expect(statuses[1].error).toMatchObject({ message: 'flow unregistered' });
      expect(fire('a.run')).toBe(false);

      // releasing a scope whose flow is gone is fine
      release();

      // not held any more when it comes back as a scoped flow
      trigger.register('a', dom('a.run'), { scoped: true });
      expect(fire('a.run')).toBe(false);

      const again = trigger.scope('a');

      expect(fire('a.run')).toBe(true);
      again();
    });

    it('lets a held scope pick up a flow that was unregistered and registered again', () => {
      const { flows, trigger } = setup();

      flows.register('a', [() => ({})]);
      trigger.register('a', dom('a.run'), { scoped: true });
      trigger.start();

      const release = trigger.scope('a');

      trigger.unregister('a');
      trigger.register('a', dom('a.run'), { scoped: true });

      expect(fire('a.run')).toBe(true);

      release();

      expect(fire('a.run')).toBe(false);
    });

    it('unregisters a scoped flow that is not held', () => {
      const { flows, trigger } = setup();

      flows.register('a', [() => ({})]);
      trigger.register('a', dom('a.run'), { scoped: true });
      trigger.unregister('a');
      trigger.start();
      trigger.scope('a');

      expect(fire('a.run')).toBe(false);
      expect(trigger.register('a', dom('a.run'))).toEqual(['a.run']);
      expect(fire('a.run')).toBe(true);
    });
  });

  describe('registerModules', () => {
    const modules = () => ({
      './flows/booking/submit.ts': { default: [() => ({})], triggers: dom('booking.submit') },
      './flows/booking/helper.ts': { default: [() => ({})] },
      './flows/search/query.ts': { default: [() => ({})], triggers: dom('search.query', 'latest') },
      './flows/README.md': { default: 'not a flow' },
    });

    it('registers every flow as scoped with scoped: true', () => {
      const { trigger } = setup();
      const result = trigger.registerModules(modules(), { base: './flows', registerFlows: true, scoped: true });

      expect(result).toEqual([
        { flowId: 'booking/submit', events: ['booking.submit'], scoped: true },
        { flowId: 'booking/helper', events: [] },
        { flowId: 'search/query', events: ['search.query'], scoped: true },
      ]);

      trigger.start();

      expect([fire('booking.submit'), fire('search.query')]).toEqual([false, false]);

      const release = trigger.scope('search/');

      expect([fire('booking.submit'), fire('search.query')]).toEqual([false, true]);

      release();

      expect([fire('booking.submit'), fire('search.query')]).toEqual([false, false]);
    });

    it.each([
      ['a prefix', 'booking/'],
      ['a list of flow ids', ['booking/submit']],
      ['a predicate', (flowId: string) => flowId.startsWith('booking/')],
    ])('scopes only the flows selected by %s, the others listen as usual', async (_name, scoped) => {
      const { trigger, names } = setup();
      const result = trigger.registerModules(modules(), { base: './flows', registerFlows: true, scoped });

      expect(result).toEqual([
        { flowId: 'booking/submit', events: ['booking.submit'], scoped: true },
        { flowId: 'booking/helper', events: [] },
        { flowId: 'search/query', events: ['search.query'] },
      ]);

      trigger.start();

      expect([fire('booking.submit'), fire('search.query')]).toEqual([false, true]);

      const release = trigger.scope('booking/');

      expect([fire('booking.submit'), fire('search.query')]).toEqual([true, true]);
      await tick();
      release();

      expect([fire('booking.submit'), fire('search.query')]).toEqual([false, true]);
      await tick();

      expect(names()).not.toContain('error');
    });

    it('keeps the result shape of flows that are not scoped', () => {
      const { trigger } = setup();

      expect(trigger.registerModules(modules(), { base: './flows', scoped: false })).toEqual([
        { flowId: 'booking/submit', events: ['booking.submit'] },
        { flowId: 'booking/helper', events: [] },
        { flowId: 'search/query', events: ['search.query'] },
      ]);
    });

    it('joins the scopes that are already held', () => {
      const { trigger } = setup();

      trigger.start();

      const release = trigger.scope('booking/');

      trigger.registerModules(modules(), { base: './flows', registerFlows: true, scoped: true });

      expect([fire('booking.submit'), fire('search.query')]).toEqual([true, false]);

      release();

      expect(fire('booking.submit')).toBe(false);
    });

    it('registers nothing when a module is invalid, a selector is invalid or a predicate throws', () => {
      const { trigger } = setup();
      const bad = { ...modules(), './flows/z.ts': { default: [() => ({})], triggers: dom('Bad Name') } };

      trigger.start();
      trigger.scope('');

      expect(() => trigger.registerModules(bad, { base: './flows', scoped: true })).toThrow(TypeError);
      expect(() => trigger.registerModules(modules(), { base: './flows', scoped: 1 as never })).toThrow(
        'dom-trigger: the scoped option must be a flow id prefix, an array of flow ids or a function',
      );
      expect(() =>
        trigger.registerModules(modules(), {
          base: './flows',
          scoped: (flowId) => {
            if (flowId === 'search/query') throw new Error('boom');
            return true;
          },
        }),
      ).toThrow('boom');
      expect([fire('booking.submit'), fire('search.query')]).toEqual([false, false]);

      // everything is still free to register
      expect(trigger.registerModules(modules(), { base: './flows' })).toHaveLength(3);
    });
  });

  it('reports to onStatus listeners added before and after the scope, and survives a throwing one', async () => {
    const { flows, trigger, names } = setup();
    const late: string[] = [];

    flows.register('a', hanging());
    trigger.register('a', dom('a.run'), { scoped: true });
    trigger.start();

    const release = trigger.scope('a');

    trigger.onStatus(() => {
      throw new Error('listener');
    });
    trigger.onStatus((status) => late.push(status.status));

    fire('a.run');
    release();

    expect(names()).toEqual(['running', 'cancelled']);
    expect(late).toEqual(['running', 'cancelled']);
  });

  it('may release or acquire from a status listener', async () => {
    const { flows, trigger, names } = setup();
    const gate = deferred<Record<string, unknown>>();

    flows.register('a', [() => gate.promise]);
    trigger.register('a', dom('a.run'), { scoped: true });
    trigger.start();

    const release = trigger.scope('a');

    trigger.onStatus((status) => {
      if (status.status === 'done') release();
    });

    fire('a.run');
    gate.resolve({});
    await tick();

    expect(names()).toEqual(['running', 'done']);
    expect(fire('a.run')).toBe(false);
  });

  it('works on a custom target and with a flows test double', () => {
    const target = new EventTarget();
    const flows = { execute: jest.fn(async () => ({})) };
    const trigger = new DomTrigger(flows, { target });

    trigger.register('a', dom('a.run'), { scoped: true });

    const release = trigger.scope('a');

    trigger.start();

    expect(target.dispatchEvent(new CustomEvent('flows:a.run', { cancelable: true }))).toBe(false);
    expect(flows.execute).toHaveBeenCalledTimes(1);

    release();
    release();

    expect(target.dispatchEvent(new CustomEvent('flows:a.run', { cancelable: true }))).toBe(true);
    trigger.stop();
  });
});

describe('resolveFlowModules', () => {
  it('is exported and returns the flow modules with their flow ids', () => {
    const submit = { default: [() => ({})], triggers: dom('booking.submit') };
    const helper = { default: [() => ({})] };

    expect(resolveFlowModules({ './flows/booking/submit.ts': submit, './flows/helper.ts': helper, './flows/notes.md': { default: 'x' } }, './flows')).toEqual([
      { flowId: 'booking/submit', module: submit },
      { flowId: 'helper', module: helper },
    ]);
    expect(resolveFlowModules({ './a/b/one.ts': submit, './a/b/c/two.ts': helper })).toEqual([
      { flowId: 'one', module: submit },
      { flowId: 'c/two', module: helper },
    ]);
    expect(() => resolveFlowModules({ './flows/a.ts': () => Promise.resolve({}) })).toThrow('is a loader function');
  });
});
