import { describe, it, expect, afterEach } from 'vitest';
import { readPins, writePins } from '../src/lib/pins.js';

const real = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
afterEach(() => { if (real) Object.defineProperty(globalThis, 'localStorage', real); else delete globalThis.localStorage; });

describe('saved rooms with storage blocked', () => {
  it('reads none and writes nothing when the localStorage getter itself throws', () => {
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new DOMException('blocked', 'SecurityError'); } });
    expect(readPins()).toEqual([]);
    expect(() => writePins(['CKB|217'])).not.toThrow();
  });
});
