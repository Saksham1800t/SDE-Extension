// `prepare(root)` must give the same answer as `isExcluded` for every element, with one query per root instead of a match per element.
import { describe, expect, it } from 'vitest';
import { createMatcher, registerOverlayHost } from '../../src/content/exclusions';

interface FakeEl { id: string; matchesSelector: boolean }

function world(excludedIds: string[]) {
  const all: FakeEl[] = Array.from({ length: 50 }, (_, i) => ({ id: `e${i}`, matchesSelector: excludedIds.includes(`e${i}`) }));
  const calls = { matches: 0, query: 0 };
  const el = (f: FakeEl) => Object.assign(f, { matches: () => (calls.matches++, f.matchesSelector) });
  const elements = all.map(el);
  const root = { querySelectorAll: () => (calls.query++, elements.filter((e) => e.matchesSelector)) };
  return { elements, root, calls };
}

describe('createMatcher().prepare', () => {
  it('agrees with isExcluded on every element', () => {
    const { elements, root } = world(['e3', 'e17', 'e49']);
    const m = createMatcher({ selector: '.x', invalid: [] });
    const test = m.prepare(root);
    for (const e of elements) expect(test(e)).toBe(m.isExcluded(e));
    expect(elements.filter((e) => test(e)).map((e) => e.id)).toEqual(['e3', 'e17', 'e49']);
  });

  it('runs one query for the whole root and no per-element match', () => {
    const { elements, root, calls } = world(['e1']);
    const test = createMatcher({ selector: '.x', invalid: [] }).prepare(root);
    for (const e of elements) test(e);
    expect(calls.query).toBe(1);
    expect(calls.matches).toBe(0);
  });

  it('with nothing to match it does not query at all, and only the overlay host is excluded', () => {
    const { elements, root, calls } = world([]);
    const test = createMatcher({ selector: '', invalid: [] }).prepare(root);
    expect(elements.some((e) => test(e))).toBe(false);
    expect(calls.query).toBe(0);
    const host = Object.assign({ matches: () => false }, {});
    registerOverlayHost(host);
    expect(test(host)).toBe(true);
  });

  it('still recognises the overlay host by identity when a selector is present, and an impostor is not excluded', () => {
    const { root } = world([]);
    const test = createMatcher({ selector: '.x', invalid: [] }).prepare(root);
    const host = { matches: () => false };
    registerOverlayHost(host);
    expect(test(host)).toBe(true);
    expect(test({ matches: () => false })).toBe(false);
  });
});
