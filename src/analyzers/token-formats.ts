// Reading and writing design tokens (PLAN §8.1, §8.2): CSS custom properties, a Tailwind theme and W3C Design Tokens JSON.
// Pure: text in, a TokenSet out (and the reverse). Nothing here evaluates code: a Tailwind config in JavaScript is only
// read as a plain object literal, and anything fancier is rejected with a message.
import { formatHex, parse } from 'culori';
import type { DiscoveredPatterns, TokenSet } from '../types/tokens';
import { round } from './parse';

export type TokenFormat = 'css' | 'tailwind' | 'w3c';

export const TOKEN_FORMATS: ReadonlyArray<{ id: TokenFormat; label: string }> = [
  { id: 'css', label: 'CSS variables' },
  { id: 'tailwind', label: 'Tailwind theme' },
  { id: 'w3c', label: 'W3C design tokens (JSON)' },
];

export interface TokenParseOk {
  ok: true;
  format: TokenFormat;
  tokens: TokenSet;
  /** Things that were read but skipped (an unsupported value, an alias that goes nowhere). */
  warnings: string[];
}
export interface TokenParseFail {
  ok: false;
  error: string;
}

export const EMPTY_TOKENS: TokenSet = { colors: {}, spacing: {}, radii: {}, fontSizes: {} };
const MAX_INPUT_CHARS = 200_000;
const MAX_TOKENS_PER_GROUP = 500;
const REM_PX = 16;

export const tokenCount = (t: TokenSet): number => Object.keys(t.colors).length + Object.keys(t.spacing).length + Object.keys(t.radii).length + Object.keys(t.fontSizes).length;

type Group = keyof TokenSet;

// ---------- values ----------

/** "#2563EB", "rgb(...)", "hsl(...)", "oklch(...)" or a named color -> lower-case hex. Transparent and see-through colors are not tokens. */
export function colorToHex(value: string): string | null {
  const v = value.trim();
  if (!v || /^(inherit|initial|unset|currentcolor|transparent)$/i.test(v)) return null;
  const c = parse(v);
  if (!c || (c.alpha ?? 1) < 1) return null;
  return formatHex(c) ?? null;
}

/** "8px", "0.5rem", "0.5em", "8" (only when `bare` is set) -> px. Percentages, calc() and keywords are not lengths here. */
export function lengthToPx(value: string | number, bare = false): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const v = value.trim().toLowerCase();
  const m = /^(-?\d*\.?\d+)(px|rem|em)?$/.exec(v);
  if (!m) return null;
  if (!m[2]) return bare || Number(m[1]) === 0 ? Number(m[1]) : null;
  return round(Number(m[1]) * (m[2] === 'px' ? 1 : REM_PX), 3);
}

/** Which group a length belongs to, from what the token is called. */
function lengthGroup(name: string): Group | null {
  const n = name.toLowerCase();
  if (/radius|rounded|corner/.test(n)) return 'radii';
  if (/font[-_.]?size|text[-_.]?(size|xs|sm|base|md|lg|xl|\d)|^text\b|[-_.]text[-_.]|type[-_.]size|\bfs[-_.]?\d|heading|display/.test(n)) return 'fontSizes';
  if (/space|spacing|gap|gutter|padding|margin|inset|\bsize\b|^size|[-_.]size[-_.]|\bsp[-_.]?\d|\bs[-_.]?\d/.test(n)) return 'spacing';
  return null;
}

// ---------- CSS custom properties ----------

const DECLARATION = /--([A-Za-z0-9_-]+)\s*:\s*([^;{}]+?)\s*(?:;|(?=}))/g;

function stripComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, '');
}

function resolveVar(value: string, vars: ReadonlyMap<string, string>, depth = 0): string | null {
  const m = /^var\(\s*--([A-Za-z0-9_-]+)\s*(?:,\s*([^)]*))?\)$/.exec(value.trim());
  if (!m) return value.trim();
  if (depth > 5) return null;
  const next = vars.get(m[1]!) ?? m[2];
  return next === undefined ? null : resolveVar(next, vars, depth + 1);
}

function put(tokens: TokenSet, group: Group, name: string, value: string | number): void {
  const bag = tokens[group] as Record<string, string | number>;
  if (Object.keys(bag).length >= MAX_TOKENS_PER_GROUP) return;
  let key = name;
  for (let i = 2; key in bag && bag[key] !== value; i++) key = `${name}-${i}`;
  bag[key] = value;
}

function emptyTokens(): TokenSet {
  return { colors: {}, spacing: {}, radii: {}, fontSizes: {} };
}

function parseCss(text: string): TokenParseOk {
  const vars = new Map<string, string>();
  for (const m of stripComments(text).matchAll(DECLARATION)) vars.set(m[1]!, m[2]!);
  const tokens = emptyTokens();
  const warnings: string[] = [];
  for (const [name, raw] of vars) {
    const value = resolveVar(raw, vars);
    if (value === null) {
      warnings.push(`--${name}: refers to a variable that is not defined here`);
      continue;
    }
    const hex = colorToHex(value);
    if (hex) {
      put(tokens, 'colors', name, hex);
      continue;
    }
    const px = lengthToPx(value);
    const group = px === null ? null : lengthGroup(name);
    if (px !== null && group) put(tokens, group, name, px);
    else if (px !== null) warnings.push(`--${name}: a length, but its name does not say whether it is spacing, a radius or a font size`);
  }
  return { ok: true, format: 'css', tokens, warnings: warnings.slice(0, 20) };
}

// ---------- Tailwind (theme object) ----------

/** Turns a JavaScript object literal into JSON without running it. Returns null when it needs more than quoting and comma tidying. */
function literalToJson(source: string): unknown {
  let s = stripComments(source).replace(/^\s*\/\/.*$/gm, '');
  const start = s.indexOf('{');
  const end = s.lastIndexOf('}');
  if (start < 0 || end < start) return undefined;
  s = s.slice(start, end + 1);
  if (/\b(require|import|function|=>|process|\$\{)/.test(s)) return undefined; // code, not data
  s = s
    .replace(/'((?:[^'\\]|\\.)*)'/g, (_m, inner: string) => JSON.stringify(inner.replace(/\\'/g, "'")))
    .replace(/([{,]\s*)([A-Za-z_$][\w$-]*)\s*:/g, '$1"$2":')
    .replace(/,\s*([}\]])/g, '$1');
  try {
    return JSON.parse(s);
  } catch {
    return undefined;
  }
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function flatten(prefix: string, node: unknown, out: Array<[string, unknown]>): void {
  if (isObject(node)) {
    for (const [k, v] of Object.entries(node)) flatten(k === 'DEFAULT' ? prefix : prefix ? `${prefix}-${k}` : k, v, out);
  } else out.push([prefix, node]);
}

function parseTailwindObject(root: Record<string, unknown>): TokenParseOk | TokenParseFail {
  const theme = isObject(root.theme) ? root.theme : root;
  const extend = isObject(theme.extend) ? theme.extend : {};
  const section = (key: string): Array<[string, unknown]> => {
    const out: Array<[string, unknown]> = [];
    for (const src of [theme[key], extend[key]]) flatten('', src, out);
    return out;
  };
  const tokens = emptyTokens();
  const warnings: string[] = [];
  for (const [name, v] of section('colors')) {
    const hex = typeof v === 'string' ? colorToHex(v) : null;
    if (hex) put(tokens, 'colors', name, hex);
    else warnings.push(`color ${name}: not a plain color value`);
  }
  const lengths: Array<[string, Group]> = [['spacing', 'spacing'], ['borderRadius', 'radii'], ['fontSize', 'fontSizes']];
  for (const [key, group] of lengths) {
    for (const [name, raw] of section(key)) {
      const first = Array.isArray(raw) ? raw[0] : raw; // fontSize: ['1rem', { lineHeight }]
      const px = typeof first === 'string' || typeof first === 'number' ? lengthToPx(first, true) : null;
      if (px !== null) put(tokens, group, name, px);
      else warnings.push(`${key} ${name}: not a plain length`);
    }
  }
  if (tokenCount(tokens) === 0) return { ok: false, error: 'No colors, spacing, radii or font sizes were found in this Tailwind theme.' };
  return { ok: true, format: 'tailwind', tokens, warnings: warnings.slice(0, 20) };
}

// ---------- W3C design tokens ----------

function w3cValue(node: Record<string, unknown>, type: string | undefined, lookup: (path: string) => unknown, depth = 0): string | number | null {
  let v = node.$value;
  if (typeof v === 'string' && /^\{[^{}]+\}$/.test(v.trim())) {
    if (depth > 5) return null;
    const target = lookup(v.trim().slice(1, -1));
    if (!isObject(target)) return null;
    return w3cValue(target, (target.$type as string | undefined) ?? type, lookup, depth + 1);
  }
  if (isObject(v) && typeof v.hex === 'string') v = v.hex; // newer color objects carry a hex fallback
  if (isObject(v) && typeof v.value === 'number' && typeof v.unit === 'string') v = `${v.value}${v.unit}`; // { value: 8, unit: "px" }
  if (typeof v === 'string' || typeof v === 'number') return v;
  return null;
}

function parseW3c(root: Record<string, unknown>): TokenParseOk | TokenParseFail {
  const tokens = emptyTokens();
  const warnings: string[] = [];
  const nodeAt = (path: string): unknown => path.split('.').reduce<unknown>((n, k) => (isObject(n) ? n[k] : undefined), root);

  const walk = (node: Record<string, unknown>, path: string[], inherited: string | undefined): void => {
    const type = typeof node.$type === 'string' ? node.$type : inherited;
    if ('$value' in node) {
      const name = path.join('-');
      const v = w3cValue(node, type, nodeAt);
      if (v === null) {
        warnings.push(`${name}: value could not be read`);
        return;
      }
      if (type === 'color' || (type === undefined && typeof v === 'string' && colorToHex(v))) {
        const hex = typeof v === 'string' ? colorToHex(v) : null;
        if (hex) put(tokens, 'colors', name, hex);
        else warnings.push(`${name}: not a plain color value`);
        return;
      }
      if (type === 'dimension' || type === 'fontSize' || type === undefined || type === 'number') {
        const px = lengthToPx(v, true);
        const group = type === 'fontSize' ? 'fontSizes' : lengthGroup(path.join('.'));
        if (px !== null && group) put(tokens, group, name, px);
        else if (px !== null) warnings.push(`${name}: a length, but its name does not say whether it is spacing, a radius or a font size`);
      }
      return;
    }
    for (const [k, child] of Object.entries(node)) {
      if (k.startsWith('$') || !isObject(child)) continue;
      walk(child, [...path, k], type);
    }
  };
  walk(root, [], undefined);
  if (tokenCount(tokens) === 0) return { ok: false, error: 'No colors, spacing, radii or font sizes were found in these design tokens.' };
  return { ok: true, format: 'w3c', tokens, warnings: warnings.slice(0, 20) };
}

function hasDollarValue(node: unknown, depth = 0): boolean {
  if (!isObject(node) || depth > 12) return false;
  return '$value' in node || Object.values(node).some((c) => hasDollarValue(c, depth + 1));
}

// ---------- entry point ----------

/** Detects the format of pasted text and reads it. Never throws. */
export function parseTokens(text: string): TokenParseOk | TokenParseFail {
  if (text.length > MAX_INPUT_CHARS) return { ok: false, error: 'This is too large to read (over 200,000 characters).' };
  const input = text.trim();
  if (!input) return { ok: false, error: 'Paste some tokens first.' };

  let result: TokenParseOk | TokenParseFail;
  if (/--[A-Za-z0-9_-]+\s*:/.test(input) && !/^\s*[{[]/.test(input)) {
    result = parseCss(input);
    if (result.ok && tokenCount(result.tokens) === 0) return { ok: false, error: 'CSS variables were found, but none is a color, spacing, radius or font size this tool can read.' };
    return result;
  }
  let data: unknown;
  try {
    data = JSON.parse(input);
  } catch {
    data = literalToJson(input);
  }
  if (!isObject(data)) return { ok: false, error: 'This is not CSS variables, a Tailwind theme or W3C design tokens. Tailwind configs must be plain objects (no require, functions or imports).' };
  result = hasDollarValue(data) ? parseW3c(data) : parseTailwindObject(data);
  return result;
}

// ---------- export ----------

const safeName = (n: string): string => n.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'token';
const px = (n: number): string => `${round(n, 3)}px`;

/** A name that already starts with one of the group's usual prefixes (as names read from CSS do) keeps it instead of getting a second one. */
function cssName(prefixes: readonly string[], name: string): string {
  const n = safeName(name);
  return prefixes.some((p) => n === p || n.startsWith(`${p}-`)) ? n : `${prefixes[0]}-${n}`;
}

export function toCss(t: TokenSet): string {
  const lines: string[] = [];
  const emit = (prefixes: readonly string[], bag: Record<string, string | number>, fmt: (v: string | number) => string) => {
    for (const [k, v] of Object.entries(bag)) lines.push(`  --${cssName(prefixes, k)}: ${fmt(v)};`);
  };
  emit(['color'], t.colors, String);
  emit(['space', 'spacing'], t.spacing, (v) => px(Number(v)));
  emit(['radius', 'rounded'], t.radii, (v) => px(Number(v)));
  emit(['font-size', 'text'], t.fontSizes, (v) => px(Number(v)));
  return `:root {\n${lines.join('\n')}\n}\n`;
}

export function toTailwind(t: TokenSet): string {
  const obj = (bag: Record<string, string | number>, fmt: (v: string | number) => string) => Object.fromEntries(Object.entries(bag).map(([k, v]) => [safeName(k), fmt(v)]));
  const extend = {
    colors: obj(t.colors, String),
    spacing: obj(t.spacing, (v) => px(Number(v))),
    borderRadius: obj(t.radii, (v) => px(Number(v))),
    fontSize: obj(t.fontSizes, (v) => px(Number(v))),
  };
  const kept = Object.fromEntries(Object.entries(extend).filter(([, v]) => Object.keys(v).length > 0));
  return `module.exports = {\n  theme: {\n    extend: ${JSON.stringify(kept, null, 2).replace(/\n/g, '\n    ')},\n  },\n};\n`;
}

export function toW3c(t: TokenSet): string {
  const group = (bag: Record<string, string | number>, type: string, fmt: (v: string | number) => string) => ({
    $type: type,
    ...Object.fromEntries(Object.entries(bag).map(([k, v]) => [safeName(k), { $value: fmt(v) }])),
  });
  const doc: Record<string, unknown> = {};
  if (Object.keys(t.colors).length) doc.color = group(t.colors, 'color', String);
  if (Object.keys(t.spacing).length) doc.spacing = group(t.spacing, 'dimension', (v) => px(Number(v)));
  if (Object.keys(t.radii).length) doc.radius = group(t.radii, 'dimension', (v) => px(Number(v)));
  if (Object.keys(t.fontSizes).length) doc.fontSize = group(t.fontSizes, 'dimension', (v) => px(Number(v)));
  return `${JSON.stringify(doc, null, 2)}\n`;
}

export function exportTokens(t: TokenSet, format: TokenFormat): { text: string; fileName: string; mime: string } {
  switch (format) {
    case 'css': return { text: toCss(t), fileName: 'tokens.css', mime: 'text/css' };
    case 'tailwind': return { text: toTailwind(t), fileName: 'tailwind.theme.js', mime: 'text/javascript' };
    case 'w3c': return { text: toW3c(t), fileName: 'tokens.json', mime: 'application/json' };
  }
}

// ---------- adopting what the page already uses ----------

const MAX_ADOPTED_COLORS = 16;

/** A token set drawn from the patterns found on the page: the starting point the person edits before saving. */
export function tokensFromDiscovered(d: DiscoveredPatterns): TokenSet {
  const t = emptyTokens();
  const seen = new Map<string, number>();
  for (const p of d.palette.slice(0, MAX_ADOPTED_COLORS)) {
    const role = p.roleHint === 'unknown' ? 'color' : p.roleHint;
    const n = (seen.get(role) ?? 0) + 1;
    seen.set(role, n);
    const hex = colorToHex(p.value);
    if (hex) put(t, 'colors', `${role}-${n}`, hex);
  }
  for (const s of d.spacing.scale) put(t, 'spacing', `${round(s, 2)}`, s);
  for (const r of d.radii) put(t, 'radii', `${round(r.value, 2)}`, r.value);
  for (const size of new Set(d.typeScale.steps.map((s) => s.fontSize))) put(t, 'fontSizes', `${round(size, 2)}`, size);
  return t;
}

/** Re-reads stored tokens defensively: only plain string/number maps survive. */
export function sanitizeTokenSet(raw: unknown): TokenSet | null {
  if (!isObject(raw)) return null;
  const out = emptyTokens();
  const read = (group: Group, value: (v: unknown) => string | number | null) => {
    const src = raw[group];
    if (!isObject(src)) return;
    for (const [k, v] of Object.entries(src).slice(0, MAX_TOKENS_PER_GROUP)) {
      const ok = value(v);
      if (ok !== null && k.length > 0 && k.length < 100) (out[group] as Record<string, string | number>)[k] = ok;
    }
  };
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v < 10_000 ? v : null);
  read('colors', (v) => (typeof v === 'string' ? colorToHex(v) : null));
  read('spacing', num);
  read('radii', num);
  read('fontSizes', num);
  return tokenCount(out) > 0 ? out : null;
}
