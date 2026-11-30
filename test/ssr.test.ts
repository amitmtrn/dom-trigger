/**
 * @jest-environment node
 */
import { Flows } from '@codeinkit/flows/core';

import { DomTrigger, createDomPort, createEmitter } from '../src';

describe('on the server (no document)', () => {
  it('really has no DOM', () => {
    expect(typeof document).toBe('undefined');
    expect(typeof window).toBe('undefined');
  });

  it('start() is a no-op that returns a teardown', () => {
    const flows = new Flows();
    const trigger = new DomTrigger(flows);

    flows.register('a', [() => ({})]);
    trigger.register('a', [{ type: 'dom', event: 'a.run' }]);

    const stop = trigger.start();

    expect(typeof stop).toBe('function');
    expect(stop).toBe(trigger.stop);
    expect(() => stop()).not.toThrow();
    expect(() => trigger.start()()).not.toThrow();
    expect(trigger.isRunning()).toBe(false);
    expect(trigger.getTarget('x')).toBeNull();
  });

  it('registerModules works without a document', () => {
    const trigger = new DomTrigger(new Flows());
    const modules = { './flows/a.ts': { default: [() => ({})], triggers: [{ type: 'dom', event: 'a.run' }] } };

    expect(trigger.registerModules(modules, { registerFlows: true })).toEqual([{ flowId: 'a', events: ['a.run'] }]);
  });

  it('emitOnDocument returns false and does not throw', () => {
    expect(createEmitter().emitOnDocument('a.run', {})).toBe(false);
  });

  it('createDomPort().emit returns false, also inside a flow', async () => {
    const flows = new Flows({ ports: { dom: createDomPort() } });

    flows.register('a', [(_data: unknown, unsafe: any) => ({ handled: unsafe.dom.emit('a.done', {}) })]);

    expect(createDomPort().emit('a.done', {})).toBe(false);
    await expect(flows.execute('a', {})).resolves.toMatchObject({ handled: false });
  });

  it('emit returns false when the runtime has no CustomEvent', () => {
    const original = (globalThis as { CustomEvent?: unknown }).CustomEvent;

    (globalThis as { CustomEvent?: unknown }).CustomEvent = undefined;
    try {
      expect(createEmitter().emit(new EventTarget(), 'a.run', {})).toBe(false);
      expect(createDomPort({ target: new EventTarget() }).emit('a.run', {})).toBe(false);
    } finally {
      (globalThis as { CustomEvent?: unknown }).CustomEvent = original;
    }
  });

  it('still works with an explicit EventTarget', async () => {
    const target = new EventTarget();
    const flows = new Flows();
    const trigger = new DomTrigger(flows, { target });
    const ran = jest.fn(() => ({}));

    flows.register('a', [ran]);
    trigger.register('a', [{ type: 'dom', event: 'a.run' }]);
    trigger.start();

    expect(createEmitter().emit(target, 'a.run', {})).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    trigger.stop();

    expect(ran).toHaveBeenCalledTimes(1);
    expect(createEmitter().emit(target, 'a.run', {})).toBe(false);
  });
});
