import { describe, expect, it } from 'vitest';
import { classifyPseudoContent, escapeAttrValue, fnv1a, guessRole, isStableToken, structuralSignature, intersectsViewport } from '../../src/content/scan-utils';

describe('structuralSignature', () => {
  it('is deterministic and shape-sensitive', () => {
    expect(structuralSignature('div', null, ['a', 'b'])).toBe(structuralSignature('div', null, ['a', 'b']));
    expect(structuralSignature('div', null, ['a', 'b'])).not.toBe(structuralSignature('div', null, ['b', 'a']));
    expect(structuralSignature('div', 'button', [])).not.toBe(structuralSignature('div', null, []));
    expect(fnv1a('x')).toMatch(/^[0-9a-f]{8}$/);
  });
  it('only looks at the first 8 children but counts all', () => {
    const a = Array(9).fill('i');
    const b = [...a.slice(0, 8), 'x'];
    expect(structuralSignature('ul', null, a)).toBe(structuralSignature('ul', null, b));
    expect(structuralSignature('ul', null, a)).not.toBe(structuralSignature('ul', null, a.slice(0, 8)));
  });
});

describe('guessRole', () => {
  it.each([
    ['button', {}, 'button'],
    ['div', { role: 'Button extra' }, 'button'],
    ['a', { hasHref: true }, 'link'],
    ['a', {}, null],
    ['input', { type: 'checkbox' }, 'checkbox'],
    ['input', { type: 'submit' }, 'button'],
    ['input', { type: 'email' }, 'textbox'],
    ['input', { type: 'hidden' }, null],
    ['input', {}, 'textbox'],
    ['h2', {}, 'heading'],
    ['span', {}, null],
  ])('%s %j -> %s', (tag, attrs, expected) => expect(guessRole(tag, attrs)).toBe(expected));
});

describe('classifyPseudoContent', () => {
  it.each([
    ['none', 'none'],
    ['normal', 'none'],
    ['""', 'empty'],
    ['"Required"', 'text'],
    ['"\\f00c"', 'decorative'],
    ['"\ue900"', 'decorative'],
    ['url("a.svg")', 'decorative'],
    ['attr(data-label)', 'text'],
    ['counter(item)', 'text'],
    ['"★"', 'text'],
  ])('%s -> %s', (content, kind) => expect(classifyPseudoContent(content)).toBe(kind));
});

describe('isStableToken', () => {
  it.each(['primary', 'btn-primary', 'checkout-form', 'nav_item', 'data-table'])('%s is stable', (t) => expect(isStableToken(t)).toBe(true));
  it.each([
    '3f2504e0-4f89-11d3-9a0c-0305e82c3301',
    'deadbeefcafe',
    'user@example.com',
    'css-1x2y3z',
    'sc-bdnxRM',
    'Button_primary__x7Fk2',
    'md:flex',
    'w-[120px]',
    ':r1:',
    'item-123456',
    'user-deadbeefcafe0123',
    '',
  ])('%s is unstable', (t) => expect(isStableToken(t)).toBe(false));
});

describe('escapeAttrValue', () => {
  it('escapes quotes and backslashes', () => expect(escapeAttrValue('a"b\\c')).toBe('a\\"b\\\\c'));
});

describe('intersectsViewport', () => {
  const box = (left: number, top: number, width: number, height: number) => ({ left, top, right: left + width, bottom: top + height, width, height });
  const vp = { width: 1000, height: 800 };

  it('is true for a box inside, and for one that only overlaps an edge', () => {
    expect(intersectsViewport(box(10, 10, 100, 100), vp, 0)).toBe(true);
    expect(intersectsViewport(box(-50, 700, 200, 200), vp, 0)).toBe(true);
    expect(intersectsViewport(box(900, -20, 300, 50), vp, 0)).toBe(true);
  });

  it('is false for a box wholly below, above, left or right of the viewport', () => {
    expect(intersectsViewport(box(0, 800, 100, 100), vp, 0)).toBe(false); // touching the bottom edge is not inside
    expect(intersectsViewport(box(0, -200, 100, 100), vp, 0)).toBe(false);
    expect(intersectsViewport(box(1000, 0, 100, 100), vp, 0)).toBe(false);
    expect(intersectsViewport(box(-300, 0, 100, 100), vp, 0)).toBe(false);
  });

  it('the margin widens the viewport on every side', () => {
    expect(intersectsViewport(box(0, 900, 100, 100), vp, 200)).toBe(true);
    expect(intersectsViewport(box(0, 1000, 100, 100), vp, 200)).toBe(false);
    expect(intersectsViewport(box(0, -250, 100, 100), vp, 200)).toBe(true);
    expect(intersectsViewport(box(1100, 0, 50, 50), vp, 200)).toBe(true);
  });

  it('a box with no area is never on screen, wherever it is', () => {
    expect(intersectsViewport(box(10, 10, 0, 100), vp, 0)).toBe(false);
    expect(intersectsViewport(box(10, 10, 100, 0), vp, 0)).toBe(false);
    expect(intersectsViewport(box(10, 10, Number.NaN, 5), vp, 0)).toBe(false);
  });
});
