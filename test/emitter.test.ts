import { Flows } from '@codeinkit/flows/core';

import { DomTrigger, createDomPort, createEmitter } from '../src';
import type { DomPort } from '../src';
import { tick } from './helpers';

type AppEvents = {
  'booking.submit': { slot: number };
  'booking.created': { id: string };
};

describe('createEmitter', () => {
  it('dispatches a bubbling, composed, cancelable CustomEvent named prefix + name', () => {
    const { emit } = createEmitter<AppEvents>();
    const button = document.createElement('button');
    const events: CustomEvent[] = [];
    const listener = (event: Event): void => {
      events.push(event as CustomEvent);
    };

    document.body.appendChild(button);
    document.addEventListener('flows:booking.submit', listener);

    expect(emit(button, 'booking.submit', { slot: 3 })).toBe(false);

    document.removeEventListener('flows:booking.submit', listener);
    button.remove();

    expect(events).toHaveLength(1);
    expect(events[0]).toBeInstanceOf(CustomEvent);
    expect(events[0].detail).toEqual({ slot: 3 });
    expect(events[0].target).toBe(button);
    expect(events[0]).toMatchObject({ type: 'flows:booking.submit', bubbles: true, composed: true, cancelable: true });
  });

  it('listen gets the detail and the event, and its teardown stops it', () => {
    const { emit, emitOnDocument, listen } = createEmitter<AppEvents>();
    const heard = jest.fn();
    const off = listen(document, 'booking.created', heard);

    expect(emitOnDocument('booking.created', { id: 'b1' })).toBe(false);
    expect(heard).toHaveBeenCalledTimes(1);
    expect(heard.mock.calls[0][0]).toEqual({ id: 'b1' });
    expect(heard.mock.calls[0][1]).toBeInstanceOf(CustomEvent);
    expect(heard.mock.calls[0][1].type).toBe('flows:booking.created');

    off();
    off();
    emit(document, 'booking.created', { id: 'b2' });

    expect(heard).toHaveBeenCalledTimes(1);
  });

  it('uses its own prefix', () => {
    const { emit, listen } = createEmitter<AppEvents>({ prefix: 'ui:' });
    const heard = jest.fn();
    const plain = jest.fn();

    document.addEventListener('ui:booking.created', plain);
    listen(document, 'booking.created', heard);
    emit(document, 'booking.created', { id: 'b1' });
    document.removeEventListener('ui:booking.created', plain);

    expect(heard).toHaveBeenCalledTimes(1);
    expect(plain).toHaveBeenCalledTimes(1);
  });

  it('throws on an invalid name', () => {
    const { emit, emitOnDocument, listen } = createEmitter();

    expect(() => emit(document, 'submit', {})).toThrow(/invalid event name/);
    expect(() => emitOnDocument('Booking.submit', {})).toThrow(TypeError);
    expect(() => listen(document, 'flows:booking.submit', () => undefined)).toThrow(TypeError);
  });

  it('creates the event in the realm of the target', () => {
    const iframe = document.createElement('iframe');

    document.body.appendChild(iframe);

    const inner = iframe.contentWindow as unknown as Window & { CustomEvent: typeof CustomEvent };
    const { emit, listen } = createEmitter<AppEvents>();
    const events: Event[] = [];

    for (const target of [inner.document.body, inner.document, inner]) {
      listen(target, 'booking.created', (_detail, event) => events.push(event));
      emit(target, 'booking.created', { id: 'b1' });
    }
    iframe.remove();

    expect(events).toHaveLength(3);
    events.forEach((event) => expect(event).toBeInstanceOf(inner.CustomEvent));
  });
});

describe('createDomPort', () => {
  it('announces on the document from an action, and a listener hears it', async () => {
    const dom = createDomPort<AppEvents>();
    const flows = new Flows({ ports: { dom } });
    const trigger = new DomTrigger(flows);
    const { emit, listen } = createEmitter<AppEvents>();
    const heard = jest.fn();
    const off = listen(document, 'booking.created', heard);

    flows.register('booking/submit', [
      (data: any, unsafe: unknown) => {
        const handled = (unsafe as { dom: DomPort<AppEvents> }).dom.emit('booking.created', { id: `b${data.detail.slot}` });

        return { handled };
      },
    ]);
    trigger.register('booking/submit', [{ type: 'dom', event: 'booking.submit' }]);

    const outputs: unknown[] = [];

    trigger.onStatus((s) => s.status === 'done' && outputs.push(s.output));
    trigger.start();

    expect(emit(document.body, 'booking.submit', { slot: 7 })).toBe(true);
    await tick();
    trigger.stop();
    off();

    expect(heard).toHaveBeenCalledTimes(1);
    expect(heard.mock.calls[0][0]).toEqual({ id: 'b7' });
    expect(outputs).toEqual([{ handled: false, $$: {} }]);
  });

  it('can start another flow: an announcement is an event like any other', async () => {
    const flows = new Flows({ ports: { dom: createDomPort() } });
    const trigger = new DomTrigger(flows);
    const ran: string[] = [];

    flows.register('submit', [(_data: unknown, unsafe: any) => (ran.push('submit'), { handled: unsafe.dom.emit('booking.created', {}) })]);
    flows.register('toast', [() => (ran.push('toast'), {})]);
    trigger.register('submit', [{ type: 'dom', event: 'booking.submit' }]);
    trigger.register('toast', [{ type: 'dom', event: 'booking.created' }]);
    trigger.start();

    createEmitter().emitOnDocument('booking.submit', {});
    await tick();
    trigger.stop();

    expect(ran).toEqual(['submit', 'toast']);
  });

  it('dispatches on its own target with its own prefix, and validates names', () => {
    const root = document.createElement('div');
    const port = createDomPort<AppEvents>({ target: root, prefix: 'ui:' });
    const heard = jest.fn();
    const onDocument = jest.fn();

    root.addEventListener('ui:booking.created', heard);
    document.addEventListener('ui:booking.created', onDocument);
    port.emit('booking.created', { id: 'b1' });
    document.removeEventListener('ui:booking.created', onDocument);

    expect(heard).toHaveBeenCalledTimes(1);
    expect(onDocument).not.toHaveBeenCalled();
    expect(() => createDomPort().emit('created', {})).toThrow(/invalid event name/);
  });
});
