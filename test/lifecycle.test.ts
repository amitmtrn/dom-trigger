import type { ActionContext } from '@codeinkit/flows/core';

import { abortableDelay, fire, setup, signalOf, tick } from './helpers';

const dom = (event: string, concurrency?: string) => [{ type: 'dom', event, concurrency }];

describe('lifecycle', () => {
  let add: jest.SpyInstance;
  let remove: jest.SpyInstance;

  const added = () => add.mock.calls.map((call) => call[0]).filter((type: string) => type.startsWith('flows:'));
  const removed = () => remove.mock.calls.map((call) => call[0]).filter((type: string) => type.startsWith('flows:'));

  beforeEach(() => {
    add = jest.spyOn(document, 'addEventListener');
    remove = jest.spyOn(document, 'removeEventListener');
  });

  afterEach(() => {
    add.mockRestore();
    remove.mockRestore();
  });

  it('adds nothing before start, then one listener per distinct event type', () => {
    const { flows, trigger } = setup();

    flows.register('a', [() => ({})]);
    flows.register('b', [() => ({})]);
    trigger.register('a', [...dom('booking.submit'), ...dom('booking.cancel')]);
    trigger.register('b', dom('booking.submit'));

    expect(added()).toEqual([]);

    trigger.start();

    expect(added()).toEqual(['flows:booking.submit', 'flows:booking.cancel']);
    expect(add.mock.calls[0][2]).toEqual({ signal: expect.any(AbortSignal) });
  });

  it('does not subscribe or run twice when started twice', async () => {
    const { flows, trigger, names } = setup();
    const action = jest.fn(() => ({}));

    flows.register('a', [action]);
    trigger.register('a', dom('booking.submit'));
    trigger.start();
    trigger.start();

    expect(added()).toEqual(['flows:booking.submit']);

    fire('booking.submit');
    await tick();

    expect(action).toHaveBeenCalledTimes(1);
    expect(names()).toEqual(['running', 'done']);
  });

  it('returns stop from start, and stop removes the listeners', async () => {
    const { flows, trigger, names } = setup();
    const action = jest.fn(() => ({}));

    flows.register('a', [action]);
    trigger.register('a', dom('booking.submit'));

    const teardown = trigger.start();

    expect(teardown).toBe(trigger.stop);

    const signal: AbortSignal = add.mock.calls[0][2].signal;

    teardown();

    expect(signal.aborted).toBe(true);
    expect(fire('booking.submit')).toBe(false);
    await tick();

    expect(action).not.toHaveBeenCalled();
    expect(names()).toEqual([]);
  });

  it('can stop many times and start again', async () => {
    const { flows, trigger } = setup();
    const action = jest.fn(() => ({}));

    flows.register('a', [action]);
    trigger.register('a', dom('booking.submit'));

    trigger.stop();
    trigger.start();
    trigger.stop();
    trigger.stop();
    trigger.start();

    expect(fire('booking.submit')).toBe(true);
    await tick();

    expect(action).toHaveBeenCalledTimes(1);
  });

  it('listens at once to a trigger registered after start', async () => {
    const { flows, trigger } = setup();
    const action = jest.fn(() => ({}));

    trigger.start();
    flows.register('late', [action]);
    trigger.register('late', dom('late.run'));

    expect(added()).toEqual(['flows:late.run']);
    expect(fire('late.run')).toBe(true);
    await tick();

    expect(action).toHaveBeenCalledTimes(1);
  });

  it('unregister aborts the runs of the flow and removes the listeners nobody needs', async () => {
    const { flows, trigger, statuses, names, onError } = setup();
    let signal: AbortSignal | undefined;
    const other = jest.fn(() => ({}));

    flows.register('slow', [
      async (_data: unknown, _unsafe: unknown, ctx?: ActionContext) => {
        signal = signalOf(ctx);
        await abortableDelay(10_000, signal);
        return {};
      },
    ]);
    flows.register('other', [other]);
    trigger.register('slow', [...dom('shared.go'), ...dom('slow.only')]);
    trigger.register('other', dom('shared.go'));
    trigger.start();

    fire('slow.only');
    await tick();

    expect(trigger.isRunning('slow')).toBe(true);

    trigger.unregister('slow');

    expect(signal!.aborted).toBe(true);
    expect((signal!.reason as Error).message).toBe('flow unregistered');
    expect(trigger.isRunning()).toBe(false);
    expect(names()).toEqual(['running', 'cancelled']);
    expect(removed()).toEqual(['flows:slow.only']);

    await tick();

    expect(fire('slow.only')).toBe(false);
    expect(fire('shared.go')).toBe(true);
    await tick();

    expect(other).toHaveBeenCalledTimes(1);
    expect(statuses.filter((s) => s.flowId === 'slow')).toHaveLength(2);
    expect(onError).not.toHaveBeenCalled();

    trigger.unregister('other');
    trigger.unregister('unknown');

    expect(removed()).toEqual(['flows:slow.only', 'flows:shared.go']);
    expect(fire('shared.go')).toBe(false);
  });

  it('listens on a custom target with a custom prefix', async () => {
    const root = document.createElement('div');
    const { flows, trigger } = setup({ target: root, prefix: 'ui:' });
    const action = jest.fn(() => ({}));

    flows.register('a', [action]);
    trigger.register('a', dom('booking.submit'));
    trigger.start();

    document.dispatchEvent(new CustomEvent('ui:booking.submit'));
    root.dispatchEvent(new CustomEvent('flows:booking.submit'));
    await tick();

    expect(action).not.toHaveBeenCalled();

    root.dispatchEvent(new CustomEvent('ui:booking.submit'));
    await tick();

    expect(action).toHaveBeenCalledTimes(1);
  });
});
