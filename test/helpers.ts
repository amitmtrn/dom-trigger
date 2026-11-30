import { Flows } from '@codeinkit/flows/core';
import type { ActionContext } from '@codeinkit/flows/core';

import { DomTrigger } from '../src';
import type { DomTriggerOptions, RunStatus } from '../src';

/** a macrotask: every pending promise chain (a whole flow without timers) is settled afterwards */
export const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

export interface Deferred<T = void> {
  promise: Promise<T>;
  resolve(value: T): void;
  reject(error: unknown): void;
}

export function deferred<T = void>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });

  return { promise, resolve, reject };
}

export const signalOf = (ctx?: ActionContext): AbortSignal => ctx!.signal as AbortSignal;

/** resolves after `ms`, rejects with the abort reason as soon as the signal aborts */
export function abortableDelay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);

    signal.addEventListener('abort', () => {
      clearTimeout(timer);
      reject(signal.reason);
    });
  });
}

export function fire(name: string, detail: unknown = {}, target: EventTarget = document): boolean {
  return !target.dispatchEvent(new CustomEvent(`flows:${name}`, { detail, bubbles: true, composed: true, cancelable: true }));
}

export interface Setup {
  flows: Flows;
  trigger: DomTrigger;
  statuses: RunStatus[];
  names(): string[];
  onError: jest.Mock;
}

/** a real Flows, a DomTrigger with a mocked onError and every status recorded. Stopped after each test */
export function setup(options: DomTriggerOptions = {}): Setup {
  const flows = new Flows();
  const onError = jest.fn();
  const trigger = new DomTrigger(flows, { onError, ...options });
  const statuses: RunStatus[] = [];

  trigger.onStatus((status) => statuses.push(status));
  cleanups.push(trigger.stop);

  return { flows, trigger, statuses, onError, names: () => statuses.map((s) => s.status) };
}

const cleanups: Array<() => void> = [];

afterEach(() => {
  cleanups.splice(0).forEach((cleanup) => cleanup());
});
