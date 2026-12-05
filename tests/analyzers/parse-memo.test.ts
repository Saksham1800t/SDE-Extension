// The analyzers memoise their string parsers (step 17). A cache must never change an answer, hand out shared mutable arrays,
// or grow without bound.
import { describe, expect, it } from 'vitest';
import { memoize, parsePx, parsePxList, splitTopLevel } from '../../src/analyzers/parse';
import { parseColor } from '../../src/analyzers/contrast';

const SAMPLES = ['0px', '8px', '8px 16px', '1px 2px 3px 4px', '-4px', '12.5px', '0', '5', 'auto', 'normal', '50%', '', ' 7px ', 'calc(1px + 2px) 3px', 'rgb(1, 2, 3) 4px', '"a b" c'];

// Reference implementations (the pre-memoisation code), kept here so the cached versions are checked against them.
function splitRef(value: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let cur = '';
  for (const ch of value) {
    if (quote) {
      cur += ch;
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      cur += ch;
    } else if (ch === '(') {
      depth++;
      cur += ch;
    } else if (ch === ')') {
      depth--;
      cur += ch;
    } else if (/\s/.test(ch) && depth === 0) {
      if (cur) out.push(cur);
      cur = '';
    } else cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}
function pxRef(token: string): number | null {
  const m = /^(-?\d*\.?\d+)(px)?$/.exec(token.trim());
  if (!m) return null;
  if (!m[2] && Number(m[1]) !== 0) return null;
  return Number(m[1]);
}

describe('memoised parsers give the same answers as the originals', () => {
  it('splitTopLevel, parsePx and parsePxList, on first and repeated calls', () => {
    for (let pass = 0; pass < 2; pass++) {
      for (const s of SAMPLES) {
        expect(splitTopLevel(s)).toEqual(splitRef(s));
        expect(parsePx(s)).toBe(pxRef(s));
        expect(parsePxList(s)).toEqual(splitRef(s).map(pxRef).filter((n): n is number => n !== null));
      }
    }
  });

  it('caches a null result (a non-length) without confusing it with a miss', () => {
    expect(parsePx('auto')).toBeNull();
    expect(parsePx('auto')).toBeNull();
    expect(parseColor('not-a-color')).toBeNull();
    expect(parseColor('not-a-color')).toBeNull();
    expect(parseColor('rgb(255, 0, 0)')).toEqual({ r: 1, g: 0, b: 0, a: 1 });
    expect(parseColor('rgba(0, 0, 0, 0.5)')?.a).toBe(0.5);
  });
});

describe('cache hygiene', () => {
  it('returns a fresh array each time, so a caller that mutates it cannot corrupt the next answer', () => {
    const a = parsePxList('8px 16px');
    a.push(999);
    a.reverse();
    expect(parsePxList('8px 16px')).toEqual([8, 16]);
    const b = splitTopLevel('a b');
    b.length = 0;
    expect(splitTopLevel('a b')).toEqual(['a', 'b']);
  });

  it('stays bounded and still answers correctly after being flooded with unique keys', () => {
    let calls = 0;
    const f = memoize((k) => (calls++, k.length));
    for (let i = 0; i < 20_000; i++) expect(f(`k${i}`)).toBe(`k${i}`.length);
    expect(calls).toBe(20_000);
    calls = 0;
    expect(f('k19999')).toBe(6); // a recent key is still cached
    expect(calls).toBe(0);
    expect(f('k0')).toBe(2); // an evicted key is recomputed, not wrong
  });

  it('computes each distinct key once', () => {
    let calls = 0;
    const f = memoize((k) => (calls++, k.toUpperCase()));
    for (let i = 0; i < 100; i++) {
      f('a');
      f('b');
    }
    expect(calls).toBe(2);
  });
});
