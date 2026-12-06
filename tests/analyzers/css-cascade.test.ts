import { describe, expect, it } from 'vitest';
import { bucketKey, colorLiteralToHex, compareSpecificity, firstColorIn, lastCompound, specificity, splitSelectorList } from '../../src/utils/css-cascade';

describe('splitSelectorList', () => {
  it('splits on top-level commas only', () => {
    expect(splitSelectorList('a, .b > c ,#d')).toEqual(['a', '.b > c', '#d']);
    expect(splitSelectorList(':is(a, b) .c, [data-x="1,2"]')).toEqual([':is(a, b) .c', '[data-x="1,2"]']);
    expect(splitSelectorList('')).toEqual([]);
  });
});

describe('specificity', () => {
  it.each([
    ['*', [0, 0, 0]],
    ['div', [0, 0, 1]],
    ['.a', [0, 1, 0]],
    ['#a', [1, 0, 0]],
    ['div.a#b', [1, 1, 1]],
    ['ul li a:hover', [0, 1, 3]],
    ['a[href]', [0, 1, 1]],
    ['p::before', [0, 0, 2]],
    ['p:before', [0, 0, 2]],
    ['.a .b > .c', [0, 3, 0]],
    [':not(.a)', [0, 1, 0]],
    [':is(#a, .b)', [1, 0, 0]],
    [':where(#a, .b) p', [0, 0, 1]],
    [':nth-child(2n+1)', [0, 1, 0]],
    ['li:nth-child(2 of .x)', [0, 2, 1]],
    [':root', [0, 1, 0]],
    ['svg|a', [0, 0, 2]],
  ] as const)('%s', (sel, expected) => expect(specificity(sel)).toEqual(expected));
  it('orders by id, then class, then type', () => {
    expect(compareSpecificity(specificity('#a'), specificity('.a.b.c.d'))).toBeGreaterThan(0);
    expect(compareSpecificity(specificity('.a'), specificity('div p span'))).toBeGreaterThan(0);
    expect(compareSpecificity(specificity('.a'), specificity('.b'))).toBe(0);
  });
});

describe('bucketKey', () => {
  it('uses the last compound: id, then class, then tag', () => {
    expect(lastCompound('.nav > ul li.active')).toBe('li.active');
    expect(lastCompound('a:not(.x y)')).toBe('a:not(.x y)');
    expect(bucketKey('.nav #main')).toEqual({ kind: 'id', name: 'main' });
    expect(bucketKey('.nav li.active')).toEqual({ kind: 'class', name: 'active' });
    expect(bucketKey('.nav > A')).toEqual({ kind: 'tag', name: 'a' });
    expect(bucketKey('*')).toEqual({ kind: 'any', name: '*' });
    expect(bucketKey(':root')).toEqual({ kind: 'any', name: '*' });
  });
  it('drops selectors that style a pseudo-element', () => {
    expect(bucketKey('.a::before')).toBeNull();
    expect(bucketKey('p:after')).toBeNull();
  });
});

describe('colorLiteralToHex', () => {
  it.each([
    ['#2563EB', '#2563eb'], ['#fff', '#ffffff'], ['#ffff', '#ffffff'], ['#2563ebff', '#2563eb'],
    ['rgb(37, 99, 235)', '#2563eb'], ['rgb(37 99 235)', '#2563eb'], ['rgb(100% 0% 0%)', '#ff0000'], ['rgba(37, 99, 235, 1)', '#2563eb'], ['rgb(37 99 235 / 100%)', '#2563eb'],
    ['hsl(0, 100%, 50%)', '#ff0000'], ['hsl(210deg 100% 50%)', '#0080ff'], ['WHITE', '#ffffff'], ['rebeccapurple', '#663399'],
  ])('%s -> %s', (input, hex) => expect(colorLiteralToHex(input)).toBe(hex));
  it.each(['transparent', 'currentColor', 'inherit', 'var(--x)', 'rgba(0, 0, 0, 0.5)', '#0000', '#2563eb80', 'color-mix(in srgb, red, blue)', 'oklch(0.6 0.2 250)', 'calc(1px)', '8px', '', 'hsl(0, 100, 50)'])('%j is not decided', (input) => expect(colorLiteralToHex(input)).toBeNull());
});

describe('firstColorIn', () => {
  it('finds the color inside shorthands', () => {
    expect(firstColorIn('1px solid #DDD')).toBe('#dddddd');
    expect(firstColorIn('url(x.png) no-repeat red')).toBe('#ff0000');
    expect(firstColorIn('2px dashed rgb(1, 2, 3) !important')).toBe('#010203');
    expect(firstColorIn('white')).toBe('#ffffff');
  });
  it('gives up when a variable is involved or there is no color', () => {
    expect(firstColorIn('1px solid var(--line)')).toBeNull();
    expect(firstColorIn('none')).toBeNull();
    expect(firstColorIn('linear-gradient(#fff, #000)')).toBeNull();
  });
});
