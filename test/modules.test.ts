import { Flows } from '@codeinkit/flows/core';

import { DomTrigger } from '../src';
import type { DomTriggerData } from '../src';
import { fire, setup, tick } from './helpers';

const flow = (extra: Record<string, unknown> = {}) => ({ default: [() => ({})], ...extra });

describe('registerModules', () => {
  describe('flow ids are the ones of flows.registerModules', () => {
    const cases: Array<[string, Record<string, unknown>, string | undefined]> = [
      ['a base', { './flows/booking/submit.ts': flow(), './flows/search.ts': flow(), './flows/a/b/c.ts': flow() }, './flows'],
      ['a base with a trailing slash', { './flows/booking/submit.ts': flow(), './flows/search.ts': flow() }, './flows/'],
      ['a base without ./', { './flows/booking/submit.ts': flow(), './flows/search.ts': flow() }, 'flows'],
      ['a base that does not match every key', { './flows/a.ts': flow(), './other/b.ts': flow() }, './flows'],
      ['an empty base', { './flows/a.ts': flow(), './flows/x/b.ts': flow() }, ''],
      ['no base: the common directory', { './src/flows/booking/submit.ts': flow(), './src/flows/booking/cancel.ts': flow(), './src/flows/search.ts': flow() }, undefined],
      ['no base and nested dirs only', { './flows/booking/submit.ts': flow(), './flows/booking/deep/er.ts': flow() }, undefined],
      ['no base and one module', { './flows/booking/submit.ts': flow() }, undefined],
      ['no base and nothing in common', { './a/one.ts': flow(), './b/two.ts': flow(), 'three.ts': flow() }, undefined],
      ['keys without ./ and absolute keys', { 'flows/a.ts': flow(), '/src/flows/b.ts': flow() }, undefined],
      ['several dots in a file name', { './flows/booking.submit.flow.ts': flow(), './flows/x.test.tsx': flow() }, './flows'],
      ['modules that are not flows', { './flows/a.ts': flow(), './flows/util.ts': { helper: 1 }, './flows/nil.ts': null, './flows/obj.ts': { default: {} } }, './flows'],
    ];

    it.each(cases)('with %s', (_title, modules, base) => {
      const options = base === undefined ? {} : { base };
      const expected = new Flows().registerModules(modules, options);
      const actual = new DomTrigger(new Flows()).registerModules(modules, options).map((r) => r.flowId);

      expect(actual).toEqual(expected);
      expect(actual.length).toBeGreaterThan(0);
    });
  });

  it('reads the triggers and the input of each module and ignores triggers that are not dom', async () => {
    const { flows, trigger, statuses, onError } = setup();
    const details: unknown[] = [];
    const modules = {
      './flows/booking/submit.ts': {
        default: [(data: unknown) => (details.push((data as DomTriggerData).detail), {})],
        triggers: [
          { type: 'http', method: 'post', path: '/bookings' },
          { type: 'dom', event: 'booking.submit' },
          { type: 'dom', event: 'booking.retry', concurrency: 'latest' },
          null,
        ],
        input: { safeParse: (v: unknown) => (typeof v === 'number' ? { success: true, data: v * 2 } : { success: false, error: new Error('nan') }) },
      },
      './flows/server-only.ts': flow({ triggers: [{ type: 'http', method: 'get', path: '/x' }], input: 'not a schema, but no dom trigger' }),
      './flows/plain.ts': flow(),
      './flows/helpers.ts': { triggers: [{ type: 'dom', event: 'never.registered' }] },
    };

    flows.registerModules(modules, { base: './flows' });

    expect(trigger.registerModules(modules, { base: './flows' })).toEqual([
      { flowId: 'booking/submit', events: ['booking.submit', 'booking.retry'] },
      { flowId: 'server-only', events: [] },
      { flowId: 'plain', events: [] },
    ]);

    trigger.start();

    expect(fire('booking.submit', 21)).toBe(true);
    expect(fire('booking.submit', 'x')).toBe(true);
    expect(fire('never.registered')).toBe(false);
    await tick();

    expect(details).toEqual([42]);
    expect(statuses.map((s) => s.status)).toEqual(['running', 'invalid', 'done']);
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it('registers the flows too with registerFlows', async () => {
    const { flows, trigger } = setup();
    const ran = jest.fn(() => ({}));
    const registerModules = jest.spyOn(flows, 'registerModules');
    const modules = { './flows/a/run.ts': { default: [ran], triggers: [{ type: 'dom', event: 'a.run' }] } };

    trigger.registerModules(modules, { base: './flows', registerFlows: true });
    trigger.start();
    fire('a.run');
    await tick();

    expect(registerModules).toHaveBeenCalledWith(modules, { base: './flows' });
    expect(ran).toHaveBeenCalledTimes(1);
  });

  it('does not register the flows by default, and skips registerFlows when flows cannot do it', () => {
    const { flows, trigger } = setup();
    const registerModules = jest.spyOn(flows, 'registerModules');
    const modules = { './flows/a.ts': flow({ triggers: [{ type: 'dom', event: 'a.run' }] }) };

    trigger.registerModules(modules);

    expect(registerModules).not.toHaveBeenCalled();

    const minimal = new DomTrigger({ execute: async () => ({}) });

    expect(minimal.registerModules(modules, { registerFlows: true })).toEqual([{ flowId: 'a', events: ['a.run'] }]);
  });

  it('throws a TypeError for the loader functions of a glob that is not eager, like flows does', () => {
    const { flows, trigger } = setup();
    const modules = { './flows/a.ts': () => Promise.resolve(flow()) };
    let expected: Error | undefined;

    try {
      flows.registerModules(modules);
    } catch (error) {
      expected = error as Error;
    }

    expect(expected).toBeInstanceOf(TypeError);
    expect(() => trigger.registerModules(modules)).toThrow(TypeError);
    expect(() => trigger.registerModules(modules)).toThrow(expected!.message);
  });

  it('throws on a duplicate (flowId, event) and on invalid modules, registering nothing at all', () => {
    const { flows, trigger } = setup();
    const registerModules = jest.spyOn(flows, 'registerModules');
    const good = flow({ triggers: [{ type: 'dom', event: 'a.run' }] });

    // 'a.ts' and 'a.js' are the same flow id
    expect(() => trigger.registerModules({ './good.ts': good, './a.ts': good, './a.js': good }, { registerFlows: true })).toThrow(/flow "a" already listens to "a.run"/);
    expect(() => trigger.registerModules({ './good.ts': good, './bad.ts': flow({ triggers: [{ type: 'dom', event: 'Bad' }] }) }, { registerFlows: true })).toThrow(/invalid event name/);
    expect(() => trigger.registerModules({ './good.ts': good, './bad.ts': flow({ triggers: 'a.run' }) })).toThrow(/must be an array/);
    expect(() => trigger.registerModules({ './good.ts': good, './bad.ts': flow({ triggers: [{ type: 'dom', event: 'b.run' }], input: 42 }) })).toThrow(/safeParse/);
    expect(registerModules).not.toHaveBeenCalled();

    expect(trigger.registerModules({ './good.ts': good })).toEqual([{ flowId: 'good', events: ['a.run'] }]);
    expect(() => trigger.registerModules({ './good.ts': good })).toThrow(/flow "good" already listens to "a.run"/);
  });

  it('runs both flows when two modules listen to one event', async () => {
    const { trigger, statuses } = setup();
    const ran: string[] = [];

    trigger.registerModules(
      {
        './flows/cart/add.ts': { default: [() => (ran.push('cart/add'), {})], triggers: [{ type: 'dom', event: 'cart.add' }] },
        './flows/analytics/track.ts': { default: [() => (ran.push('analytics/track'), {})], triggers: [{ type: 'dom', event: 'cart.add', concurrency: 'parallel' }] },
      },
      { registerFlows: true },
    );
    trigger.start();

    fire('cart.add');
    await tick();

    expect(ran).toEqual(['cart/add', 'analytics/track']);
    expect(statuses.filter((s) => s.status === 'done').map((s) => s.flowId)).toEqual(['cart/add', 'analytics/track']);
  });
});
