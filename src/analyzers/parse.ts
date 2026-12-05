// Pure parsers for computed-style strings (resolved values, e.g. "8px 16px", "rgb(0, 0, 0)").

// A page has a few dozen distinct style strings repeated across thousands of elements, so parsed results are memoised by string.
// A cache only holds the result of a pure function of its key, so it cannot change an answer. It is emptied when it grows large, so
// a page with many unique values cannot make it unbounded. `undefined` is not a cacheable result.
const CACHE_LIMIT = 4096;
export function memoize<V>(compute: (key: string) => V): (key: string) => V {
  const cache = new Map<string, V>();
  return (key) => {
    const hit = cache.get(key);
    if (hit !== undefined) return hit;
    const value = compute(key);
    if (cache.size >= CACHE_LIMIT) cache.clear();
    cache.set(key, value);
    return value;
  };
}

/** Split on whitespace that is not inside parentheses or quotes. */
function splitTopLevelUncached(value: string): string[] {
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

const splitMemo = memoize(splitTopLevelUncached);
/** Callers get their own array, so mutating it cannot corrupt the cache. */
export function splitTopLevel(value: string): string[] {
  return splitMemo(value).slice();
}

function parsePxUncached(token: string): number | null {
  const m = /^(-?\d*\.?\d+)(px)?$/.exec(token.trim());
  if (!m) return null;
  if (!m[2] && Number(m[1]) !== 0) return null; // unitless non-zero is not a length
  return Number(m[1]);
}
const NOT_PX = Symbol('not a length'); // a null result must be cacheable too
const pxMemo = memoize<number | typeof NOT_PX>((token) => parsePxUncached(token) ?? NOT_PX);

/** "12px" -> 12, "0" -> 0; anything else (%, auto, normal, em) -> null. */
export function parsePx(token: string): number | null {
  const hit = pxMemo(token);
  return hit === NOT_PX ? null : hit;
}

const pxListMemo = memoize((value: string): number[] => {
  const out: number[] = [];
  for (const t of splitTopLevelUncached(value)) {
    const n = parsePxUncached(t);
    if (n !== null) out.push(n);
  }
  return out;
});
export function parsePxList(value: string): number[] {
  return pxListMemo(value).slice();
}

/** First family of a font-family list, unquoted and lower-cased for grouping. */
export function firstFontFamily(value: string): string | null {
  const first = value.split(',')[0]?.trim().replace(/^["']|["']$/g, '');
  return first ? first : null;
}

/** line-height in px; 'normal' is approximated as 1.2 x font-size. */
export function lineHeightPx(lineHeight: string, fontSizePx: number): number {
  if (lineHeight === 'normal') return round(fontSizePx * 1.2, 2);
  return parsePx(lineHeight) ?? round(fontSizePx * 1.2, 2);
}

export function round(n: number, digits: number): number {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}
