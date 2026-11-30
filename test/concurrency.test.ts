import { withTimeout } from '@codeinkit/flows-hoa';
import type { ActionContext } from '@codeinkit/flows/core';

import type { DomTriggerData } from '../src';
import { abortableDelay, deferred, fire, setup, signalOf, tick } from './helpers';
import type { Deferred } from './helpers';

const dom = (event: string, concurrency?: string) => [{ type: 'dom', event, concurrency }];

/** a flow whose single action waits for a gate, one gate per run, opened by the test */
function gated(log: string[] = []) {
  const gates: Array<Deferred> = [];
  const action = async (data: unknown) => {
    const { detail } = data as DomTriggerData<string>;
    const gate = deferred();

    gates.push(gate);
    log.push(`start ${detail}`);
    await gate.promise;
    log.push(`end ${detail}`);
    return { detail };
  };

  return { gates, action, log };
}

describe('concurrency', () => {
  it("'drop' is the default: a repeat while one is running is dropped", async () => {
    const { flows, trigger, statuses, names, onError } = setup();
    const { gates, action, log } = gated();

    flows.register('a', [action]);
    trigger.register('a', dom('a.run'));
    trigger.start();

    fire('a.run', 'first');
    expect(fire('a.run', 'second')).toBe(true);
    await tick();

    expect(names()).toEqual(['running', 'dropped']);
    expect(statuses[1]).toEqual({ status: 'dropped', flowId: 'a', event: 'a.run', runId: expect.any(String) });
    expect(statuses[1].runId).not.toBe(statuses[0].runId);

    gates[0].resolve();
    await tick();

    expect(log).toEqual(['start first', 'end first']);
    expect(names()).toEqual(['running', 'dropped', 'done']);
    expect(onError).not.toHaveBeenCalled();

    fire('a.run', 'third');
    await tick();

    expect(log).toEqual(['start first', 'end first', 'start third']);
    gates[1].resolve();
  });

  it("'latest' cancels the previous run through its signal and completes the new one", async () => {
    const { flows, trigger, statuses, onError } = setup();
    const signals: AbortSignal[] = [];
    const finished: string[] = [];

    flows.register('search', [
      async (data: unknown, _unsafe: unknown, ctx?: ActionContext) => {
        const { detail } = data as DomTriggerData<string>;

        signals.push(signalOf(ctx));
        await abortableDelay(20, signalOf(ctx));
        finished.push(detail);
        return { results: [detail] };
      },
    ]);
    trigger.register('search', dom('search.query', 'latest'));
    trigger.start();

    fire('search.query', 'a');
    await tick();
    fire('search.query', 'ab');

    expect(signals[0].aborted).toBe(true);
    expect(signals[0].reason).toMatchObject({ name: 'AbortError', code: 'ABORT_ERR' });
    expect(statuses.map((s) => s.status)).toEqual(['running', 'cancelled', 'running']);
    expect(statuses[1].runId).toBe(statuses[0].runId);
    expect(statuses[1].error).toBe(signals[0].reason);

    await new Promise((resolve) => setTimeout(resolve, 40));

    expect(finished).toEqual(['ab']);
    expect(signals[1].aborted).toBe(false);
    expect(statuses.map((s) => s.status)).toEqual(['running', 'cancelled', 'running', 'done']);
    expect(statuses[3]).toMatchObject({ runId: statuses[2].runId, output: { results: ['ab'] } });
    expect(onError).not.toHaveBeenCalled();
  });

  it("'latest' ignores the late result of a cancelled run that does not watch its signal", async () => {
    const { flows, trigger, names } = setup();
    const { gates, action } = gated();

    flows.register('a', [action]);
    trigger.register('a', dom('a.run', 'latest'));
    trigger.start();

    fire('a.run', 'old');
    fire('a.run', 'new');
    gates[0].resolve();
    await tick();

    expect(names()).toEqual(['running', 'cancelled', 'running']);

    gates[1].resolve();
    await tick();

    expect(names()).toEqual(['running', 'cancelled', 'running', 'done']);
  });

  it("'queue' runs one after another, in order", async () => {
    const { flows, trigger, statuses, names } = setup();
    const { gates, action, log } = gated();

    flows.register('a', [action]);
    trigger.register('a', dom('a.run', 'queue'));
    trigger.start();

    fire('a.run', '1');
    fire('a.run', '2');
    fire('a.run', '3');
    await tick();

    expect(log).toEqual(['start 1']);
    expect(names()).toEqual(['running']);
    expect(trigger.isRunning('a')).toBe(true);

    gates[0].resolve();
    await tick();

    expect(log).toEqual(['start 1', 'end 1', 'start 2']);

    gates[1].resolve();
    await tick();
    gates[2].resolve();
    await tick();

    expect(log).toEqual(['start 1', 'end 1', 'start 2', 'end 2', 'start 3', 'end 3']);
    expect(names()).toEqual(['running', 'done', 'running', 'done', 'running', 'done']);
    expect(statuses.filter((s) => s.status === 'done').map((s) => (s.output as { detail: string }).detail)).toEqual(['1', '2', '3']);
    expect(trigger.isRunning()).toBe(false);
  });

  it("'queue' goes on after a run that failed", async () => {
    const { flows, trigger, names, onError } = setup();

    flows.register('a', [
      (data: unknown) => {
        if ((data as DomTriggerData).detail === 'bad') throw new Error('bad');
        return {};
      },
    ]);
    trigger.register('a', dom('a.run', 'queue'));
    trigger.start();

    fire('a.run', 'bad');
    fire('a.run', 'good');
    await tick();

    expect(names()).toEqual(['running', 'error', 'running', 'done']);
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it("'queue' drops the waiting runs on stop without starting them", async () => {
    const { flows, trigger, statuses, names } = setup();
    const { gates, action, log } = gated();

    flows.register('a', [action]);
    trigger.register('a', dom('a.run', 'queue'));
    trigger.start();

    fire('a.run', '1');
    fire('a.run', '2');
    fire('a.run', '3');
    await tick();
    trigger.stop();
    gates[0].resolve();
    await tick();

    expect(log).toEqual(['start 1', 'end 1']);
    expect(names()).toEqual(['running', 'cancelled', 'cancelled', 'cancelled']);
    expect(new Set(statuses.map((s) => s.runId)).size).toBe(3);
    expect(trigger.isRunning()).toBe(false);
  });

  it("'parallel' runs all of them at the same time", async () => {
    const { flows, trigger, names } = setup();
    const { gates, action, log } = gated();

    flows.register('a', [action]);
    trigger.register('a', dom('a.run', 'parallel'));
    trigger.start();

    fire('a.run', '1');
    fire('a.run', '2');
    await tick();

    expect(log).toEqual(['start 1', 'start 2']);

    gates[1].resolve();
    await tick();
    gates[0].resolve();
    await tick();

    expect(log).toEqual(['start 1', 'start 2', 'end 2', 'end 1']);
    expect(names()).toEqual(['running', 'running', 'done', 'done']);
  });

  it('is per (flowId, event): other events and other flows are not dropped', async () => {
    const { flows, trigger, statuses } = setup();
    const a = gated();
    const b = gated();

    flows.register('a', [a.action]);
    flows.register('b', [b.action]);
    trigger.register('a', [...dom('a.run'), ...dom('a.other')]);
    trigger.register('b', dom('a.run'));
    trigger.start();

    fire('a.run', '1');
    fire('a.other', '2');
    fire('a.run', '3');
    await tick();

    expect(statuses.map((s) => `${s.flowId} ${s.event} ${s.status}`)).toEqual([
      'a a.run running',
      'b a.run running',
      'a a.other running',
      'a a.run dropped',
      'b a.run dropped',
    ]);
    expect(a.log).toEqual(['start 1', 'start 2']);
    expect(b.log).toEqual(['start 1']);

    [...a.gates, ...b.gates].forEach((gate) => gate.resolve());
  });
});

describe('cancellation', () => {
  it('stop() aborts the run in flight with an AbortError and never calls onError', async () => {
    const { flows, trigger, statuses, onError } = setup();
    let signal: AbortSignal | undefined;
    const after = jest.fn(() => ({}));

    flows.register('a', [
      async (_data: unknown, _unsafe: unknown, ctx?: ActionContext) => {
        signal = signalOf(ctx);
        await abortableDelay(10_000, signal);
        return {};
      },
      after,
    ]);
    trigger.register('a', dom('a.run'));
    trigger.start();

    fire('a.run');
    await tick();
    trigger.stop();

    const reason = signal!.reason as Error & { code: string };

    expect(signal!.aborted).toBe(true);
    expect(reason).toBeInstanceOf(Error);
    expect(reason.name).toBe('AbortError');
    expect(reason.code).toBe('ABORT_ERR');
    expect(reason.message).toBe('dom-trigger stopped');
    expect(trigger.isRunning()).toBe(false);
    expect(trigger.getTarget(statuses[0].runId)).toBeNull();

    await tick();

    expect(after).not.toHaveBeenCalled();
    expect(statuses.map((s) => s.status)).toEqual(['running', 'cancelled']);
    expect(statuses[1].error).toBe(reason);
    expect(onError).not.toHaveBeenCalled();
  });

  it('stops the flow before its next action even when the action ignores the signal', async () => {
    const { flows, trigger, names, onError } = setup();
    const gate = deferred();
    const after = jest.fn(() => ({}));

    flows.register('a', [() => gate.promise.then(() => ({})), after]);
    trigger.register('a', dom('a.run'));
    trigger.start();

    fire('a.run');
    await tick();
    trigger.stop();
    gate.resolve();
    await tick();

    expect(after).not.toHaveBeenCalled();
    expect(names()).toEqual(['running', 'cancelled']);
    expect(onError).not.toHaveBeenCalled();
  });

  it('reaches the inner action of withTimeout: its ctx.signal aborts when the trigger stops', async () => {
    const { flows, trigger, names, onError } = setup();
    let inner: AbortSignal | undefined;
    let innerError: unknown;

    flows.register('a', [
      withTimeout(
        async (_data: unknown, _unsafe: unknown, ctx?: ActionContext) => {
          inner = signalOf(ctx);
          await abortableDelay(10_000, inner).catch((error) => {
            innerError = error;
            throw error;
          });
          return {};
        },
        { ms: 5_000 },
      ),
    ]);
    trigger.register('a', dom('a.run'));
    trigger.start();

    fire('a.run');
    await tick();

    expect(inner!.aborted).toBe(false);

    trigger.stop();
    await tick();

    expect(inner!.aborted).toBe(true);
    expect(innerError).toMatchObject({ name: 'AbortError', code: 'ABORT_ERR', message: 'dom-trigger stopped' });
    expect(names()).toEqual(['running', 'cancelled']);
    expect(onError).not.toHaveBeenCalled();
  });

  it("a withTimeout that fires is an 'error', not a cancellation", async () => {
    const { flows, trigger, statuses, onError } = setup();

    flows.register('a', [
      withTimeout(
        async (_data: unknown, _unsafe: unknown, ctx?: ActionContext) => {
          await abortableDelay(10_000, signalOf(ctx));
          return {};
        },
        { ms: 10 },
      ),
    ]);
    trigger.register('a', dom('a.run'));
    trigger.start();

    fire('a.run');
    await new Promise((resolve) => setTimeout(resolve, 40));

    expect(statuses.map((s) => s.status)).toEqual(['running', 'error']);
    expect(statuses[1].error).toMatchObject({ name: 'ActionTimeoutError' });
    expect(onError).toHaveBeenCalledTimes(1);
  });
});
