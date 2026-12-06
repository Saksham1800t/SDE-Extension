// Pure CSS helpers for the stylesheet index (PLAN §8.2, tier 2): selector splitting, specificity, a cheap index key for the
// rightmost part of a selector, and reading colors out of declared values. No DOM, so they are unit-testable.

export type Specificity = readonly [number, number, number];

const OPEN = new Set(['(', '[']);
const CLOSE = new Set([')', ']']);

/** Splits on commas that are not inside (), [] or a string. */
export function splitSelectorList(list: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let cur = '';
  for (let i = 0; i < list.length; i++) {
    const ch = list[i]!;
    if (quote) {
      cur += ch;
      if (ch === '\\') cur += list[++i] ?? '';
      else if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      cur += ch;
    } else if (OPEN.has(ch)) {
      depth++;
      cur += ch;
    } else if (CLOSE.has(ch)) {
      depth--;
      cur += ch;
    } else if (ch === ',' && depth === 0) {
      out.push(cur.trim());
      cur = '';
    } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

const PSEUDO_ELEMENT_LEGACY = /^:(before|after|first-line|first-letter)$/i;
const MATCHES_ANY = new Set(['is', 'not', 'has', 'matches', '-webkit-any', '-moz-any']);

const add = (a: Specificity, b: Specificity): Specificity => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const max = (a: Specificity, b: Specificity): Specificity => (compareSpecificity(a, b) >= 0 ? a : b);

export function compareSpecificity(a: Specificity, b: Specificity): number {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

/** Index just past the ")" that closes the "(" at `open`. */
function closingParen(s: string, open: number): number {
  let depth = 0;
  let quote: string | null = null;
  for (let i = open; i < s.length; i++) {
    const ch = s[i]!;
    if (quote) {
      if (ch === '\\') i++;
      else if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '(') depth++;
    else if (ch === ')' && --depth === 0) return i + 1;
  }
  return s.length;
}

/** Specificity of one complex selector (no top-level commas). Close enough to the spec for ordering declarations. */
export function specificity(selector: string): Specificity {
  let rest = selector;
  let total: Specificity = [0, 0, 0];

  // Functional pseudo-classes first, because their arguments hold selectors of their own.
  for (;;) {
    const m = /:([a-zA-Z-]+)\(/.exec(rest);
    if (!m) break;
    const open = m.index + m[0].length - 1;
    const end = closingParen(rest, open);
    const name = m[1]!.toLowerCase();
    const inner = rest.slice(open + 1, end - 1);
    if (name === 'where') {
      // contributes nothing
    } else if (MATCHES_ANY.has(name)) {
      total = add(total, splitSelectorList(inner).map(specificity).reduce<Specificity>(max, [0, 0, 0]));
    } else if (name === 'nth-child' || name === 'nth-last-child') {
      const of = /\sof\s(.+)$/i.exec(inner);
      total = add(total, add([0, 1, 0], of ? specificity(of[1]!) : [0, 0, 0]));
    } else {
      total = add(total, [0, 1, 0]);
    }
    rest = `${rest.slice(0, m.index)} ${rest.slice(end)}`;
  }

  rest = rest.replace(/\[[^\]]*\]/g, () => {
    total = add(total, [0, 1, 0]);
    return ' ';
  });
  rest = rest.replace(/::?[a-zA-Z-]+/g, (m) => {
    total = add(total, m.startsWith('::') || PSEUDO_ELEMENT_LEGACY.test(m) ? [0, 0, 1] : [0, 1, 0]);
    return ' ';
  });
  rest = rest.replace(/#[^\s.#>+~:[\]()]+/g, () => {
    total = add(total, [1, 0, 0]);
    return ' ';
  });
  rest = rest.replace(/\.[^\s.#>+~:[\]()]+/g, () => {
    total = add(total, [0, 1, 0]);
    return ' ';
  });
  // What is left are type selectors and combinators.
  for (const part of rest.split(/[\s>+~|]+/)) if (part && part !== '*' && /^[a-zA-Z_-]/.test(part)) total = add(total, [0, 0, 1]);
  return total;
}

/** The last compound of a selector (everything after the last top-level combinator). */
export function lastCompound(selector: string): string {
  let depth = 0;
  let quote: string | null = null;
  let start = 0;
  for (let i = 0; i < selector.length; i++) {
    const ch = selector[i]!;
    if (quote) {
      if (ch === '\\') i++;
      else if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (OPEN.has(ch)) depth++;
    else if (CLOSE.has(ch)) depth--;
    else if (depth === 0 && (ch === ' ' || ch === '>' || ch === '+' || ch === '~' || ch === '\t' || ch === '\n')) start = i + 1;
  }
  return selector.slice(start);
}

export type BucketKey = { kind: 'id' | 'class' | 'tag' | 'any'; name: string };

/** Which elements can a selector possibly match: those with this id, this class, this tag, or any. A cheap prefilter before `matches`. */
export function bucketKey(selector: string): BucketKey | null {
  const compound = lastCompound(selector);
  if (/::|:(before|after|first-line|first-letter)\b/i.test(compound)) return null; // styles a pseudo-element, not the element
  const id = /#((?:\\.|[\w-])+)/.exec(compound);
  if (id) return { kind: 'id', name: id[1]! };
  const cls = /\.((?:\\.|[\w-])+)/.exec(compound);
  if (cls) return { kind: 'class', name: cls[1]! };
  const tag = /^([a-zA-Z][\w-]*)/.exec(compound);
  if (tag) return { kind: 'tag', name: tag[1]!.toLowerCase() };
  return { kind: 'any', name: '*' };
}

// ---------- colors ----------

const NAMED: Record<string, string> = {
  black: '#000000', white: '#ffffff', red: '#ff0000', green: '#008000', blue: '#0000ff', yellow: '#ffff00', orange: '#ffa500', purple: '#800080',
  pink: '#ffc0cb', gray: '#808080', grey: '#808080', silver: '#c0c0c0', navy: '#000080', teal: '#008080', maroon: '#800000', lime: '#00ff00',
  aqua: '#00ffff', cyan: '#00ffff', magenta: '#ff00ff', fuchsia: '#ff00ff', olive: '#808000', brown: '#a52a2a', gold: '#ffd700', indigo: '#4b0082',
  violet: '#ee82ee', crimson: '#dc143c', coral: '#ff7f50', tomato: '#ff6347', salmon: '#fa8072', khaki: '#f0e68c', ivory: '#fffff0', beige: '#f5f5dc',
  lavender: '#e6e6fa', turquoise: '#40e0d0', tan: '#d2b48c', whitesmoke: '#f5f5f5', lightgray: '#d3d3d3', lightgrey: '#d3d3d3', darkgray: '#a9a9a9',
  darkgrey: '#a9a9a9', dimgray: '#696969', dimgrey: '#696969', gainsboro: '#dcdcdc', rebeccapurple: '#663399',
};

const hex2 = (n: number): string => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');

function channel(token: string, percentScale: number): number | null {
  const m = /^(-?\d*\.?\d+)(%?)$/.exec(token);
  if (!m) return null;
  return m[2] ? (Number(m[1]) / 100) * percentScale : Number(m[1]);
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return [f(0) * 255, f(8) * 255, f(4) * 255];
}

/**
 * A declared color that is one plain opaque color: #rgb, #rrggbb, rgb(), hsl(), or a common name. Anything else (var(), calc(),
 * color-mix(), currentColor, transparent, anything with alpha below 1) is not decided here and gives null.
 */
export function colorLiteralToHex(value: string): string | null {
  const v = value.trim().toLowerCase();
  if (v.includes('var(')) return null;
  const named = NAMED[v];
  if (named) return named;
  let m = /^#([0-9a-f]{3,8})$/.exec(v);
  if (m) {
    const h = m[1]!;
    if (h.length === 3) return `#${h[0]}${h[0]}${h[1]}${h[1]}${h[2]}${h[2]}`;
    if (h.length === 4) return h[3] === 'f' ? `#${h[0]}${h[0]}${h[1]}${h[1]}${h[2]}${h[2]}` : null;
    if (h.length === 6) return `#${h}`;
    if (h.length === 8) return h.slice(6) === 'ff' ? `#${h.slice(0, 6)}` : null;
    return null;
  }
  m = /^(rgba?|hsla?)\(\s*([^)]*)\)$/.exec(v);
  if (!m) return null;
  const parts = m[2]!.split(/[\s,/]+/).filter(Boolean);
  if (parts.length < 3 || parts.length > 4) return null;
  if (parts.length === 4) {
    const alpha = channel(parts[3]!, 1);
    if (alpha === null || alpha < 1) return null;
  }
  if (m[1]!.startsWith('rgb')) {
    const rgb = parts.slice(0, 3).map((p) => channel(p, 255));
    return rgb.some((c) => c === null) ? null : `#${rgb.map((c) => hex2(c!)).join('')}`;
  }
  const h = Number.parseFloat(parts[0]!.replace(/deg$/, ''));
  const s = channel(parts[1]!, 1);
  const l = channel(parts[2]!, 1);
  if (!Number.isFinite(h) || s === null || l === null || !parts[1]!.endsWith('%') || !parts[2]!.endsWith('%')) return null;
  return `#${hslToRgb(((h % 360) + 360) % 360, s, l).map(hex2).join('')}`;
}

/** The first plain color found in a declared value such as "1px solid #ddd" or "url(x) no-repeat red". Null when there is none or when var() is involved. */
export function firstColorIn(value: string): string | null {
  const stripped = value.replace(/\s+!important\s*$/i, '');
  if (stripped.includes('var(')) return null;
  const direct = colorLiteralToHex(stripped);
  if (direct) return direct;
  const tokens: string[] = [];
  let depth = 0;
  let cur = '';
  for (const ch of stripped) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (/\s/.test(ch) && depth === 0) {
      if (cur) tokens.push(cur);
      cur = '';
    } else cur += ch;
  }
  if (cur) tokens.push(cur);
  for (const t of tokens) {
    const hex = colorLiteralToHex(t);
    if (hex) return hex;
  }
  return null;
}

/** "rgb(37, 99, 235)" as the browser reports computed colors -> "#2563eb". Transparent and translucent colors give null. */
export function computedColorToHex(value: string): string | null {
  return colorLiteralToHex(value);
}
