import { describe, expect, it } from 'vitest';
import { BUILT_IN_EXCLUSION_SELECTORS, compileExclusions, createMatcher, IGNORE_ATTRIBUTE, isExclusionsConfig, registerOverlayHost } from '../../src/content/exclusions';

const valid = (s: string) => !s.includes('!!');

describe('compileExclusions', () => {
  it('always includes the ignore attribute', () => {
    const c = compileExclusions({ selectors: [], builtInSignatures: false }, valid);
    expect(c.selector).toBe(`[${IGNORE_ATTRIBUTE}]`);
    expect(c.invalid).toEqual([]);
  });
  it('adds built-in signatures only when enabled', () => {
    expect(compileExclusions({ selectors: [], builtInSignatures: true }, valid).selector).toContain('#onetrust-consent-sdk');
    expect(compileExclusions({ selectors: [], builtInSignatures: false }, valid).selector).not.toContain('onetrust');
  });
  it('keeps valid user selectors, reports invalid ones, ignores blanks', () => {
    const c = compileExclusions({ selectors: ['.promo', '  ', '!!bad', ' #x '], builtInSignatures: false }, valid);
    expect(c.selector).toBe(`[${IGNORE_ATTRIBUTE}], .promo, #x`);
    expect(c.invalid).toEqual(['!!bad']);
  });
  it('built-in list has no blanks or duplicates', () => {
    expect(new Set(BUILT_IN_EXCLUSION_SELECTORS).size).toBe(BUILT_IN_EXCLUSION_SELECTORS.length);
    expect(BUILT_IN_EXCLUSION_SELECTORS.every((s) => s.trim() === s && s.length > 0)).toBe(true);
  });
});

describe('createMatcher', () => {
  const fake = (matchesAny: boolean) => ({ matches: () => matchesAny });
  it('delegates to element.matches', () => {
    const m = createMatcher({ selector: '.x', invalid: [] });
    expect(m.isExcluded(fake(true))).toBe(true);
    expect(m.isExcluded(fake(false))).toBe(false);
  });
  it('excludes the overlay host by identity only', () => {
    const m = createMatcher({ selector: '.x', invalid: [] });
    const host = fake(false);
    const impostor = { ...fake(false), localName: 'ui-lint-overlay' };
    registerOverlayHost(host);
    expect(m.isExcluded(host)).toBe(true);
    expect(m.isExcluded(impostor)).toBe(false);
  });
  it('matches nothing when the selector is empty', () => {
    expect(createMatcher({ selector: '', invalid: ['a'] }).isExcluded(fake(true))).toBe(false);
  });
});

describe('isExclusionsConfig', () => {
  it.each([
    [{ selectors: ['a'], builtInSignatures: true }, true],
    [{ selectors: [1], builtInSignatures: true }, false],
    [{ selectors: [] }, false],
    [null, false],
    ['x', false],
  ])('%j -> %s', (v, ok) => expect(isExclusionsConfig(v)).toBe(ok));
});
