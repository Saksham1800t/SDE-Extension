import { describe, expect, it } from 'vitest';
import { ElementRegistry } from '../../src/content/element-registry';
import { TimeSlicer, yieldToMain } from '../../src/utils/yield';
import { isDevHostname } from '../../src/utils/dev-origin';

describe('ElementRegistry', () => {
  it('returns stable ids and resolves them back', () => {
    const r = new ElementRegistry<object>('t');
    const a = {};
    const b = {};
    const idA = r.getId(a);
    expect(r.getId(a)).toBe(idA);
    expect(r.getId(b)).not.toBe(idA);
    expect(r.lookup(idA)).toBe(a);
    expect(r.lookup('missing')).toBeNull();
  });
  it('prefixes ids so frames do not collide', () => {
    expect(new ElementRegistry<object>('x').getId({})).not.toBe(new ElementRegistry<object>('y').getId({}));
  });
});

describe('yield', () => {
  it('yieldToMain resolves via the MessageChannel fallback', async () => {
    await expect(yieldToMain()).resolves.toBeUndefined();
  });
  it('TimeSlicer yields only after the budget is spent', async () => {
    let t = 0;
    let yielded = 0;
    const s = new TimeSlicer(8, () => t, async () => void yielded++);
    expect(await s.tick()).toBe(false);
    t = 7.9;
    expect(await s.tick()).toBe(false);
    t = 8;
    expect(await s.tick()).toBe(true);
    expect(yielded).toBe(1);
    t = 10; // a new slice started at 8, so only 2 ms elapsed
    expect(await s.tick()).toBe(false);
  });
});

describe('isDevHostname', () => {
  it.each(['localhost', '127.0.0.1', '[::1]', 'app.local', 'x.localhost'])('%s is dev', (h) => expect(isDevHostname(h)).toBe(true));
  it.each(['example.com', 'localhost.evil.com', '10.0.0.5'])('%s is not dev', (h) => expect(isDevHostname(h)).toBe(false));
  it('honours the allowlist', () => expect(isDevHostname('staging.acme.dev', ['staging.acme.dev'])).toBe(true));
});
