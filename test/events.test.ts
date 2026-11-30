import { SupportedHooks } from '@codeinkit/flows/core';
import type { ActionContext } from '@codeinkit/flows/core';

import { createEmitter } from '../src';
import type { DomTriggerData, RunStatus } from '../src';
import { deferred, fire, setup, tick } from './helpers';

const dom = (event: string, concurrency?: string) => [{ type: 'dom', event, concurrency }];

describe('event -> flow', () => {
  it('runs the flow with { event, detail, runId, source } and reports running then done', async () => {
    const { flows, trigger, statuses } = setup({ runId: () => 'run-1', route: () => '/bookings/new' });
    let received: unknown;

    flows.register('booking/submit', [
      (data: unknown) => {
        received = data;
        return { saved: true };
      },
    ]);
    trigger.register('booking/submit', dom('booking.submit'));
    trigger.start();

    fire('booking.submit', { slot: 3 });
    await tick();

    expect(received).toEqual({
      event: 'booking.submit',
      detail: { slot: 3 },
      runId: 'run-1',
      source: { flowId: 'booking/submit', route: '/bookings/new' },
    });
    expect(statuses).toEqual([
      { status: 'running', flowId: 'booking/submit', event: 'booking.submit', runId: 'run-1' },
      { status: 'done', flowId: 'booking/submit', event: 'booking.submit', runId: 'run-1', output: { saved: true, $$: {} } },
    ]);
  });

  it('gives the runId and the signal to execute: ctx.runId, ctx.signal and every hook', async () => {
    const { flows, trigger } = setup();
    const hookRunIds: string[] = [];
    let data: DomTriggerData | undefined;
    let ctx: ActionContext | undefined;

    for (const hook of [SupportedHooks.PRE_FLOW, SupportedHooks.PRE_ACTION, SupportedHooks.POST_ACTION, SupportedHooks.POST_FLOW]) {
      flows.hook(hook, (payload) => hookRunIds.push(payload.runId));
    }
    flows.register('a', [
      (d: unknown, _unsafe: unknown, c?: ActionContext) => {
        data = d as DomTriggerData;
        ctx = c;
        return {};
      },
    ]);
    trigger.register('a', dom('a.run'));
    trigger.start();

    fire('a.run');
    await tick();

    expect(data!.runId).toEqual(expect.any(String));
    expect(data!.runId).not.toBe('');
    expect(ctx!.runId).toBe(data!.runId);
    expect(hookRunIds).toEqual([data!.runId, data!.runId, data!.runId, data!.runId]);
    expect(ctx!.signal).toBeInstanceOf(AbortSignal);
    expect(ctx!.signal!.aborted).toBe(false);
  });

  it('calls execute(flowId, data, scope, { signal, runId }) on anything that has execute', async () => {
    const execute = jest.fn(async () => ({ ok: true }));
    const scope = { store: {} };
    const { DomTrigger } = jest.requireActual('../src');
    const trigger = new DomTrigger({ execute }, { scope: () => scope });

    trigger.register('a', dom('a.run'));
    trigger.start();
    fire('a.run', 7);
    await tick();
    trigger.stop();

    const [flowId, data, givenScope, options] = execute.mock.calls[0] as unknown as [string, DomTriggerData, unknown, { signal: AbortSignal; runId: string }];

    expect(flowId).toBe('a');
    expect(data.detail).toBe(7);
    expect(givenScope).toBe(scope);
    expect(options.signal).toBeInstanceOf(AbortSignal);
    expect(options.runId).toBe(data.runId);
  });

  it('gives every run a new id and an empty scope by default', async () => {
    const { flows, trigger, statuses } = setup();
    const scopes: unknown[] = [];

    flows.register('a', [
      (_data: unknown, unsafe: unknown) => {
        scopes.push(unsafe);
        return {};
      },
    ]);
    trigger.register('a', dom('a.run'));
    trigger.start();

    fire('a.run');
    await tick();
    fire('a.run');
    await tick();

    const ids = statuses.filter((s) => s.status === 'done').map((s) => s.runId);

    expect(new Set(ids).size).toBe(2);
    expect(scopes).toEqual([{}, {}]);
  });

  it('includes the current route by default', async () => {
    const { flows, trigger } = setup();
    let data: DomTriggerData | undefined;

    flows.register('a', [(d: unknown) => ((data = d as DomTriggerData), {})]);
    trigger.register('a', dom('a.run'));
    trigger.start();
    window.history.pushState({}, '', '/rooms/12?tab=1');

    fire('a.run');
    await tick();

    expect(data!.source).toEqual({ flowId: 'a', route: '/rooms/12' });
  });

  it('prevents the default of handled events only: emit() returns true when handled', async () => {
    const { flows, trigger } = setup();
    const { emit } = createEmitter();

    flows.register('a', [() => ({})]);
    trigger.register('a', dom('a.run'));
    trigger.start();

    const event = new CustomEvent('flows:a.run', { cancelable: true });

    document.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(true);
    expect(emit(document, 'a.run', {})).toBe(true);
    expect(emit(document, 'nobody.listens', {})).toBe(false);
    await tick();
  });

  it('handles events that bubble from a nested element, and getTarget is that element during the run', async () => {
    const { flows, trigger, statuses } = setup();
    const gate = deferred();
    const button = document.createElement('button');
    const form = document.createElement('form');

    form.appendChild(button);
    document.body.appendChild(form);
    flows.register('a', [() => gate.promise.then(() => ({}))]);
    trigger.register('a', dom('a.run'));
    trigger.start();

    expect(fire('a.run', {}, button)).toBe(true);

    const { runId } = statuses[0];

    expect(trigger.getTarget(runId)).toBe(button);
    expect(trigger.isRunning()).toBe(true);
    expect(trigger.isRunning('a')).toBe(true);
    expect(trigger.isRunning('a', 'a.run')).toBe(true);
    expect(trigger.isRunning('a', 'a.other')).toBe(false);
    expect(trigger.isRunning('b')).toBe(false);

    gate.resolve();
    await tick();

    expect(trigger.getTarget(runId)).toBeNull();
    expect(trigger.getTarget('unknown')).toBeNull();
    expect(trigger.isRunning()).toBe(false);
    form.remove();
  });

  it('gives the original target of an event that crosses a shadow root', async () => {
    const { flows, trigger, statuses } = setup();
    const gate = deferred();
    const host = document.createElement('div');
    const inner = document.createElement('button');

    host.attachShadow({ mode: 'open' }).appendChild(inner);
    document.body.appendChild(host);
    flows.register('a', [() => gate.promise.then(() => ({}))]);
    trigger.register('a', dom('a.run'));
    trigger.start();

    fire('a.run', {}, inner);

    expect(trigger.getTarget(statuses[0].runId)).toBe(inner);

    gate.resolve();
    await tick();
    host.remove();
  });

  it('runs every flow that listens to the event', async () => {
    const { flows, trigger, statuses } = setup();
    const ran: string[] = [];

    flows.register('one', [() => (ran.push('one'), {})]);
    flows.register('two', [() => (ran.push('two'), {})]);
    trigger.register('one', dom('shared.go'));
    trigger.register('two', dom('shared.go'));
    trigger.start();

    fire('shared.go');
    await tick();

    expect(ran).toEqual(['one', 'two']);
    expect(statuses.filter((s) => s.status === 'done').map((s) => s.flowId)).toEqual(['one', 'two']);
    expect(statuses[0].runId).not.toBe(statuses[1].runId);
  });
});

describe('validation', () => {
  const schema = {
    safeParse(value: unknown) {
      const v = value as { slot?: unknown } | null;

      return v && typeof v.slot === 'string' && /^\d+$/.test(v.slot)
        ? { success: true as const, data: { slot: Number(v.slot) } }
        : { success: false as const, error: new Error('slot must be a number') };
    },
  };

  it('uses the parsed data of a safeParse schema', async () => {
    const { flows, trigger, names, onError } = setup();
    let data: DomTriggerData | undefined;

    flows.register('a', [(d: unknown) => ((data = d as DomTriggerData), {})]);
    trigger.register('a', dom('a.run'), { input: schema });
    trigger.start();

    fire('a.run', { slot: '42', extra: true });
    await tick();

    expect(data!.detail).toEqual({ slot: 42 });
    expect(names()).toEqual(['running', 'done']);
    expect(onError).not.toHaveBeenCalled();
  });

  it("reports 'invalid' and does not run the flow when safeParse fails", async () => {
    const { flows, trigger, statuses, onError } = setup({ runId: () => 'r1' });
    const action = jest.fn(() => ({}));

    flows.register('a', [action]);
    trigger.register('a', dom('a.run'), { input: schema });
    trigger.start();

    expect(fire('a.run', { slot: 'x' })).toBe(true);
    await tick();

    expect(action).not.toHaveBeenCalled();
    expect(statuses).toEqual([{ status: 'invalid', flowId: 'a', event: 'a.run', runId: 'r1', error: expect.any(Error) }]);
    expect((statuses[0].error as Error).message).toBe('slot must be a number');
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith(statuses[0].error, { status: 'invalid', flowId: 'a', event: 'a.run', runId: 'r1' });
    expect(trigger.isRunning()).toBe(false);
  });

  it('supports a schema that only has parse() and throws', async () => {
    const { flows, trigger, names, onError } = setup();
    const details: unknown[] = [];
    const parseOnly = {
      parse(value: unknown) {
        if (typeof value !== 'string') throw new TypeError('expected a string');
        return value.trim();
      },
    };

    flows.register('a', [(d: unknown) => (details.push((d as DomTriggerData).detail), {})]);
    trigger.register('a', dom('a.run'), { input: parseOnly });
    trigger.start();

    fire('a.run', '  hello ');
    await tick();
    fire('a.run', 12);
    await tick();

    expect(details).toEqual(['hello']);
    expect(names()).toEqual(['running', 'done', 'invalid']);
    expect(onError).toHaveBeenCalledTimes(1);
    expect((onError.mock.calls[0][0] as Error).message).toBe('expected a string');
    expect(onError.mock.calls[0][1].status).toBe('invalid');
  });
});

describe('errors', () => {
  const rejections: unknown[] = [];
  const onUnhandled = (reason: unknown): void => {
    rejections.push(reason);
  };

  beforeAll(() => {
    process.on('unhandledRejection', onUnhandled);
  });

  afterAll(() => {
    process.off('unhandledRejection', onUnhandled);
  });

  afterEach(async () => {
    await tick();
    await tick();
    expect(rejections).toEqual([]);
  });

  it("reports 'error' and calls onError when an action throws", async () => {
    const { flows, trigger, statuses, onError } = setup({ runId: () => 'r1' });
    const boom = new Error('boom');

    flows.register('a', [
      () => {
        throw boom;
      },
    ]);
    trigger.register('a', dom('a.run'));
    trigger.start();

    fire('a.run');
    await tick();

    expect(statuses).toEqual([
      { status: 'running', flowId: 'a', event: 'a.run', runId: 'r1' },
      { status: 'error', flowId: 'a', event: 'a.run', runId: 'r1', error: boom },
    ]);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith(boom, { status: 'error', flowId: 'a', event: 'a.run', runId: 'r1' });
    expect(trigger.isRunning()).toBe(false);
  });

  it('survives an execute() that throws synchronously, a throwing onError and throwing options', async () => {
    const { DomTrigger } = jest.requireActual('../src');
    const seen: RunStatus[] = [];
    let routeWorks = true;
    const trigger = new DomTrigger(
      {
        execute: () => {
          throw new Error('sync');
        },
      },
      {
        onError: () => {
          throw new Error('onError is broken');
        },
        route: () => {
          if (routeWorks) return '/';
          throw new Error('route is broken');
        },
      },
    );

    trigger.onStatus((s: RunStatus) => seen.push(s));
    trigger.register('a', dom('a.run'));
    trigger.start();

    fire('a.run');
    await tick();
    routeWorks = false;
    fire('a.run');
    await tick();
    trigger.stop();

    expect(seen.map((s) => s.status)).toEqual(['running', 'error', 'error']);
    expect((seen[1].error as Error).message).toBe('sync');
    expect((seen[2].error as Error).message).toBe('route is broken');
    expect(trigger.isRunning()).toBe(false);
  });

  it('logs with console.error by default', async () => {
    const { DomTrigger } = jest.requireActual('../src');
    const log = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const boom = new Error('boom');
    const trigger = new DomTrigger({ execute: () => Promise.reject(boom) });

    trigger.register('a', dom('a.run'));
    trigger.start();
    fire('a.run');
    await tick();
    trigger.stop();

    expect(log).toHaveBeenCalledTimes(1);
    expect(log.mock.calls[0][0]).toContain('flow "a" on "a.run"');
    expect(log.mock.calls[0][1]).toBe(boom);
    log.mockRestore();
  });

  it('is not broken by a status listener that throws, and stops telling an unsubscribed one', async () => {
    const { flows, trigger, names } = setup();
    const action = jest.fn(() => ({}));
    const quiet = jest.fn();

    trigger.onStatus(() => {
      throw new Error('listener is broken');
    });

    const unsubscribe = trigger.onStatus(quiet);

    flows.register('a', [action]);
    trigger.register('a', dom('a.run'));
    trigger.start();

    fire('a.run');
    await tick();

    expect(quiet).toHaveBeenCalledTimes(2);

    unsubscribe();
    fire('a.run');
    await tick();

    expect(action).toHaveBeenCalledTimes(2);
    expect(quiet).toHaveBeenCalledTimes(2);
    expect(names()).toEqual(['running', 'done', 'running', 'done']);
  });
});
