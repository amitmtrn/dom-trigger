import { DEFAULT_PREFIX, EVENT_NAME_RE, isEventName } from '../src';
import { setup } from './helpers';

describe('event names', () => {
  it.each(['booking.submit', 'booking.created', 'a.b', 'search-box.query', 'booking.slot.pick', 'v2.item9.add'])('accepts %s', (name) => {
    expect(isEventName(name)).toBe(true);
    expect(EVENT_NAME_RE.test(name)).toBe(true);
  });

  it.each(['booking', 'Booking.submit', 'booking.Submit', 'booking..submit', '.submit', 'booking.', '9lives.go', 'booking.9', 'booking submit', 'booking_form.submit', 'flows:booking.submit', ''])(
    'rejects %j',
    (name) => {
      expect(isEventName(name)).toBe(false);
    },
  );

  it('rejects values that are not strings', () => {
    expect(isEventName(undefined)).toBe(false);
    expect(isEventName(null)).toBe(false);
    expect(isEventName(42)).toBe(false);
    expect(isEventName(['booking.submit'])).toBe(false);
  });

  it('has the flows: prefix by default', () => {
    expect(DEFAULT_PREFIX).toBe('flows:');
  });
});

describe('trigger definitions', () => {
  it('throws on an invalid event name', () => {
    const { trigger } = setup();

    expect(() => trigger.register('booking/submit', [{ type: 'dom', event: 'submit' }])).toThrow(/invalid event name "submit"/);
    expect(() => trigger.register('booking/submit', [{ type: 'dom', event: 'Booking.Submit' }])).toThrow(TypeError);
    expect(() => trigger.register('booking/submit', [{ type: 'dom' }])).toThrow(TypeError);
  });

  it('throws on an unknown concurrency, a bad flow id, bad triggers and a bad input schema', () => {
    const { trigger } = setup();

    expect(() => trigger.register('f', [{ type: 'dom', event: 'a.b', concurrency: 'first' }])).toThrow(/invalid concurrency "first"/);
    expect(() => trigger.register('', [{ type: 'dom', event: 'a.b' }])).toThrow(/flowId/);
    expect(() => trigger.register('f', 'a.b' as never)).toThrow(/must be an array/);
    expect(() => trigger.register('f', [{ type: 'dom', event: 'a.b' }], { input: {} as never })).toThrow(/safeParse/);
  });

  it('registers nothing when one trigger of the list is invalid', () => {
    const { trigger } = setup();

    expect(() => trigger.register('f', [{ type: 'dom', event: 'a.b' }, { type: 'dom', event: 'nope' }])).toThrow();
    expect(trigger.register('f', [{ type: 'dom', event: 'a.b' }])).toEqual(['a.b']);
  });

  it('throws on a duplicate (flowId, event) and allows several flows on one event', () => {
    const { trigger } = setup();

    trigger.register('f', [{ type: 'dom', event: 'a.b' }]);

    expect(() => trigger.register('f', [{ type: 'dom', event: 'a.b' }])).toThrow(/flow "f" already listens to "a.b"/);
    expect(() => trigger.register('g', [{ type: 'dom', event: 'c.d' }, { type: 'dom', event: 'c.d' }])).toThrow(/already listens/);
    expect(trigger.register('g', [{ type: 'dom', event: 'a.b' }])).toEqual(['a.b']);
  });

  it('needs something with execute()', () => {
    const { DomTrigger } = jest.requireActual('../src');

    expect(() => new DomTrigger({})).toThrow(/execute/);
  });
});
