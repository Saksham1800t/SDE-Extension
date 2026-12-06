import { describe, expect, it } from 'vitest';
import { colorToHex, exportTokens, lengthToPx, parseTokens, sanitizeTokenSet, tokenCount, tokensFromDiscovered } from '../../src/analyzers/token-formats';
import type { DiscoveredPatterns, TokenSet } from '../../src/types/tokens';

const ok = (text: string) => {
  const r = parseTokens(text);
  if (!r.ok) throw new Error(r.error);
  return r;
};

describe('values', () => {
  it('turns colors into lower-case hex and drops see-through ones', () => {
    expect(colorToHex('#2563EB')).toBe('#2563eb');
    expect(colorToHex('rgb(37, 99, 235)')).toBe('#2563eb');
    expect(colorToHex('hsl(0 0% 100%)')).toBe('#ffffff');
    expect(colorToHex('rebeccapurple')).toBe('#663399');
    expect(colorToHex('rgba(0, 0, 0, 0.5)')).toBeNull();
    expect(colorToHex('transparent')).toBeNull();
    expect(colorToHex('inherit')).toBeNull();
    expect(colorToHex('8px')).toBeNull();
  });
  it('turns lengths into px', () => {
    expect(lengthToPx('8px')).toBe(8);
    expect(lengthToPx('0.5rem')).toBe(8);
    expect(lengthToPx('1.5em')).toBe(24);
    expect(lengthToPx('0')).toBe(0);
    expect(lengthToPx('8')).toBeNull();
    expect(lengthToPx('8', true)).toBe(8);
    expect(lengthToPx('50%')).toBeNull();
    expect(lengthToPx('calc(1px + 2px)')).toBeNull();
  });
});

describe('CSS variables', () => {
  const css = `
    /* brand */
    :root {
      --color-primary: #2563eb;
      --color-ink: rgb(17, 24, 39);
      --space-2: 8px;
      --space-4: 1rem;
      --radius-md: 6px;
      --font-size-lg: 1.25rem;
      --font-family-body: Inter, sans-serif;
      --brand: var(--color-primary);
      --gone: var(--missing);
      --mystery: 12px;
    }`;
  it('reads colors, spacing, radii and font sizes from their names', () => {
    const r = ok(css);
    expect(r.format).toBe('css');
    expect(r.tokens.colors).toEqual({ 'color-primary': '#2563eb', 'color-ink': '#111827', brand: '#2563eb' });
    expect(r.tokens.spacing).toEqual({ 'space-2': 8, 'space-4': 16 });
    expect(r.tokens.radii).toEqual({ 'radius-md': 6 });
    expect(r.tokens.fontSizes).toEqual({ 'font-size-lg': 20 });
  });
  it('says what it skipped instead of guessing', () => {
    const w = ok(css).warnings.join('\n');
    expect(w).toMatch(/--gone/);
    expect(w).toMatch(/--mystery/);
  });
  it('reads a Tailwind v4 @theme block', () => {
    const r = ok('@theme { --color-brand-500: #3b82f6; --spacing-4: 1rem; --radius-lg: 0.5rem; --text-sm: 0.875rem; }');
    expect(r.tokens.colors).toEqual({ 'color-brand-500': '#3b82f6' });
    expect(r.tokens.spacing).toEqual({ 'spacing-4': 16 });
    expect(r.tokens.radii).toEqual({ 'radius-lg': 8 });
    expect(r.tokens.fontSizes).toEqual({ 'text-sm': 14 });
  });
  it('fails clearly when nothing in it is a token', () => {
    const r = parseTokens(':root { --font-family-body: Inter; --z-modal: 40; }');
    expect(r).toMatchObject({ ok: false });
  });
});

describe('Tailwind theme', () => {
  it('reads a JSON theme, nested colors, DEFAULT keys, extend and [size, options] font sizes', () => {
    const r = ok(JSON.stringify({
      theme: {
        colors: { white: '#fff', brand: { DEFAULT: '#2563eb', 700: '#1d4ed8' } },
        extend: { spacing: { 4: '1rem', 18: '4.5rem' }, borderRadius: { lg: '0.5rem' } },
        fontSize: { sm: ['0.875rem', { lineHeight: '1.25rem' }], base: '1rem' },
      },
    }));
    expect(r.format).toBe('tailwind');
    expect(r.tokens.colors).toEqual({ white: '#ffffff', brand: '#2563eb', 'brand-700': '#1d4ed8' });
    expect(r.tokens.spacing).toEqual({ 4: 16, 18: 72 });
    expect(r.tokens.radii).toEqual({ lg: 8 });
    expect(r.tokens.fontSizes).toEqual({ sm: 14, base: 16 });
  });
  it('reads a plain-object JavaScript config without running it', () => {
    const r = ok(`
      // tailwind.config.js
      module.exports = {
        content: ['./src/**/*.tsx'],
        theme: {
          extend: {
            colors: { primary: '#2563eb', },
            spacing: { 'gutter': '24px' },
          },
        },
      };`);
    expect(r.format).toBe('tailwind');
    expect(r.tokens.colors).toEqual({ primary: '#2563eb' });
    expect(r.tokens.spacing).toEqual({ gutter: 24 });
  });
  it.each([
    ['a require inside the theme', "module.exports = { theme: { colors: { a: require('./colors') } } }"],
    ['a function', 'module.exports = { theme: { colors: { a: fn() } } }'],
    ['an arrow function', 'module.exports = { theme: ({ theme }) => ({ colors: {} }) }'],
  ])('refuses %s instead of evaluating it', (_n, src) => {
    expect(parseTokens(src)).toMatchObject({ ok: false });
  });
});

describe('W3C design tokens', () => {
  const doc = {
    color: { $type: 'color', primary: { $value: '#2563EB' }, brand: { $value: '{color.primary}' }, ghost: { $value: 'rgba(0,0,0,0.1)' } },
    spacing: { $type: 'dimension', sm: { $value: '8px' }, md: { $value: { value: 1, unit: 'rem' } } },
    radius: { $type: 'dimension', card: { $value: '12px' } },
    fontSize: { $type: 'dimension', body: { $value: '1rem' } },
    note: { $description: 'ignored' },
  };
  it('reads groups, inherited types, aliases and dimension objects', () => {
    const r = ok(JSON.stringify(doc));
    expect(r.format).toBe('w3c');
    expect(r.tokens.colors).toEqual({ 'color-primary': '#2563eb', 'color-brand': '#2563eb' });
    expect(r.tokens.spacing).toEqual({ 'spacing-sm': 8, 'spacing-md': 16 });
    expect(r.tokens.radii).toEqual({ 'radius-card': 12 });
    expect(r.tokens.fontSizes).toEqual({ 'fontSize-body': 16 });
    expect(r.warnings.join('\n')).toMatch(/color-ghost/);
  });
  it('survives an alias loop', () => {
    const r = parseTokens(JSON.stringify({ a: { $type: 'color', x: { $value: '{a.y}' }, y: { $value: '{a.x}' }, z: { $value: '#fff' } } }));
    expect(r).toMatchObject({ ok: true });
  });
});

describe('input limits', () => {
  it.each(['', '   ', 'hello', '[1, 2]', '{ "a": 1 }'])('rejects %j', (text) => expect(parseTokens(text)).toMatchObject({ ok: false }));
  it('rejects huge input', () => expect(parseTokens(`:root { --a: #fff; }${' '.repeat(210_000)}`)).toMatchObject({ ok: false }));
  it('caps tokens per group', () => {
    const many = Array.from({ length: 700 }, (_, i) => `--space-${i}: ${i}px;`).join('\n');
    expect(Object.keys(ok(`:root{${many}}`).tokens.spacing)).toHaveLength(500);
  });
});

describe('export', () => {
  const t: TokenSet = { colors: { 'Brand Blue': '#2563eb' }, spacing: { 4: 16 }, radii: { md: 6 }, fontSizes: { sm: 14 } };
  it('writes CSS that reads back as the same tokens', () => {
    const { text, fileName } = exportTokens(t, 'css');
    expect(fileName).toBe('tokens.css');
    expect(text).toContain('--color-brand-blue: #2563eb;');
    expect(ok(text).tokens).toEqual({ colors: { 'color-brand-blue': '#2563eb' }, spacing: { 'space-4': 16 }, radii: { 'radius-md': 6 }, fontSizes: { 'font-size-sm': 14 } });
  });
  it('does not prefix a name twice, so import then export keeps the names', () => {
    const css = [':root {', '  --color-brand: #ff00ff;', '  --spacing-sm: 8px;', '  --rounded-lg: 12px;', '  --text-sm: 14px;', '}', ''].join('\n');
    expect(exportTokens(ok(css).tokens, 'css').text).toBe(css);
  });
  it('writes a Tailwind theme that reads back', () => {
    const { text } = exportTokens(t, 'tailwind');
    expect(text).toMatch(/^module\.exports = /);
    const r = ok(text);
    expect(r.format).toBe('tailwind');
    expect(r.tokens).toEqual({ colors: { 'brand-blue': '#2563eb' }, spacing: { 4: 16 }, radii: { md: 6 }, fontSizes: { sm: 14 } });
  });
  it('writes W3C JSON that reads back', () => {
    const { text, mime } = exportTokens(t, 'w3c');
    expect(mime).toBe('application/json');
    expect(JSON.parse(text).color.$type).toBe('color');
    const r = ok(text);
    expect(r.format).toBe('w3c');
    expect(tokenCount(r.tokens)).toBe(4);
  });
  it('omits empty groups in a Tailwind theme', () => {
    expect(exportTokens({ colors: { a: '#fff' }, spacing: {}, radii: {}, fontSizes: {} }, 'tailwind').text).not.toContain('spacing');
  });
});

describe('adopting what the page uses', () => {
  const d: DiscoveredPatterns = {
    isSuggestionOnly: true,
    palette: [
      { value: '#ffffff', roleHint: 'surface', usageWeight: 10, mergedValues: [] },
      { value: '#111827', roleHint: 'text', usageWeight: 5, mergedValues: [] },
      { value: '#2563eb', roleHint: 'accent', usageWeight: 2, mergedValues: [] },
      { value: '#f3f4f6', roleHint: 'surface', usageWeight: 1, mergedValues: [] },
    ],
    spacing: { base: 8, coverage: 0.9, scale: [8, 16, 24] },
    typeScale: { ratio: 1.25, fit: 0.95, steps: [{ fontSize: 14, fontWeight: 400, lineHeight: 20, count: 9 }, { fontSize: 14, fontWeight: 600, lineHeight: 20, count: 2 }, { fontSize: 20, fontWeight: 700, lineHeight: 28, count: 1 }] },
    fontFamilies: [],
    radii: [{ value: 6, count: 10 }],
    variants: { button: 1, input: 1, card: 0, badge: 0 },
  };
  it('names colors by role and lists scales once', () => {
    const t = tokensFromDiscovered(d);
    expect(t.colors).toEqual({ 'surface-1': '#ffffff', 'text-1': '#111827', 'accent-1': '#2563eb', 'surface-2': '#f3f4f6' });
    expect(t.spacing).toEqual({ 8: 8, 16: 16, 24: 24 });
    expect(t.radii).toEqual({ 6: 6 });
    expect(t.fontSizes).toEqual({ 14: 14, 20: 20 });
  });
  it('can be edited as CSS and read back', () => {
    expect(ok(exportTokens(tokensFromDiscovered(d), 'css').text).tokens.colors).toMatchObject({ 'color-accent-1': '#2563eb' });
  });
});

describe('stored tokens', () => {
  it('keeps only plain values and returns null when nothing is left', () => {
    expect(sanitizeTokenSet(null)).toBeNull();
    expect(sanitizeTokenSet({ colors: { a: 'nope' } })).toBeNull();
    expect(sanitizeTokenSet({ colors: { a: '#FFF', b: 3 }, spacing: { x: 8, y: -1, z: 'a' }, radii: [1], fontSizes: { s: 14 } })).toEqual({ colors: { a: '#ffffff' }, spacing: { x: 8 }, radii: {}, fontSizes: { s: 14 } });
  });
});
