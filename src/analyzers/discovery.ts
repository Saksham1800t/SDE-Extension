// Infers the implied design system from the rendered page (PLAN §8.1). Suggestions only, never enforced.
import { differenceCiede2000, formatHex, oklch, parse } from 'culori';
import type { ElementSnapshot } from '../types/snapshot';
import type { DiscoveredPatterns, PaletteRole } from '../types/tokens';
import type { RuleConfig } from '../types/config';
import { firstFontFamily, lineHeightPx, memoize, parsePx, parsePxList, round, splitTopLevel } from './parse';

type Variants = DiscoveredPatterns['variants'];
const NO_VARIANTS: Variants = { button: 0, input: 0, card: 0, badge: 0 };

// ---------- palette ----------

type Usage = 'bg' | 'text' | 'border';

interface ColorAcc {
  hex: string;
  bg: number;
  text: number;
  border: number;
}

const NO_HEX = Symbol('no hex'); // a null result must be cacheable too
const toHexAndAlphaMemo = memoize<{ hex: string; alpha: number } | typeof NO_HEX>((css) => {
  const c = parse(css);
  if (!c) return NO_HEX;
  const hex = formatHex(c);
  if (!hex) return NO_HEX;
  return { hex, alpha: c.alpha ?? 1 };
});
function toHexAndAlpha(css: string): { hex: string; alpha: number } | null {
  const hit = toHexAndAlphaMemo(css);
  return hit === NO_HEX ? null : hit;
}

function addColor(acc: Map<string, ColorAcc>, css: string, usage: Usage, weight: number): void {
  if (weight <= 0) return;
  const c = toHexAndAlpha(css);
  if (!c || c.alpha < 0.05) return; // fully transparent contributes nothing
  const entry = acc.get(c.hex) ?? { hex: c.hex, bg: 0, text: 0, border: 0 };
  entry[usage] += weight * c.alpha;
  acc.set(c.hex, entry);
}

function borderWidthPx(borderWidth: string): number {
  return Math.max(0, ...parsePxList(borderWidth));
}

function discoverPalette(visible: readonly ElementSnapshot[], cfg: RuleConfig): DiscoveredPatterns['palette'] {
  const acc = new Map<string, ColorAcc>();
  for (const el of visible) {
    const { styles: s, rectDoc: r } = el;
    addColor(acc, s.backgroundColor, 'bg', r.width * r.height);
    if (el.textLength > 0) addColor(acc, s.color, 'text', el.textLength);
    const bw = borderWidthPx(s.borderWidth);
    if (bw > 0) {
      const first = splitTopLevel(s.borderColor)[0];
      if (first) addColor(acc, first, 'border', (r.width + r.height) * 2 * bw);
    }
  }

  const totals = { bg: 0, text: 0, border: 0 };
  for (const e of acc.values()) {
    totals.bg += e.bg;
    totals.text += e.text;
    totals.border += e.border;
  }
  const kinds = (Object.values(totals) as number[]).filter((t) => t > 0).length;
  if (kinds === 0) return [];

  // Each usage kind is normalised to sum to 1, so area, text length and border length are comparable.
  const norm = (v: number, total: number) => (total > 0 ? v / total : 0);
  const candidates = [...acc.values()]
    .map((e) => {
      const nb = norm(e.bg, totals.bg);
      const nt = norm(e.text, totals.text);
      const nd = norm(e.border, totals.border);
      return { hex: e.hex, nb, nt, nd, weight: (nb + nt + nd) / kinds };
    })
    .sort((a, b) => b.weight - a.weight || a.hex.localeCompare(b.hex))
    .slice(0, cfg.paletteMaxCandidates);

  const deltaE = differenceCiede2000();
  interface Cluster { rep: string; nb: number; nt: number; nd: number; weight: number; merged: string[] }
  const clusters: Cluster[] = [];
  for (const c of candidates) {
    const color = parse(c.hex);
    const home = clusters.find((k) => {
      const rep = parse(k.rep);
      return color && rep && deltaE(color, rep) < cfg.paletteMergeDeltaE;
    });
    if (home) {
      home.nb += c.nb;
      home.nt += c.nt;
      home.nd += c.nd;
      home.weight += c.weight;
      home.merged.push(c.hex);
    } else {
      clusters.push({ rep: c.hex, nb: c.nb, nt: c.nt, nd: c.nd, weight: c.weight, merged: [c.hex] });
    }
  }

  return clusters.slice(0, cfg.paletteOutputMax).map((k) => ({
    value: k.rep,
    roleHint: roleFor(k, cfg),
    usageWeight: round(k.weight, 4),
    mergedValues: k.merged.filter((h) => h !== k.rep),
  }));
}

function roleFor(k: { rep: string; nb: number; nt: number; nd: number }, cfg: RuleConfig): PaletteRole {
  const total = k.nb + k.nt + k.nd;
  if (total <= 0) return 'unknown';
  const chroma = oklch(k.rep)?.c ?? 0;
  const p = cfg.rolePredominance;
  if (k.nd / total >= p) return 'border';
  if (k.nb / total >= p) return chroma >= cfg.paletteAccentChroma ? 'accent' : 'surface';
  if (k.nt / total >= p) return chroma >= cfg.paletteAccentChroma ? 'accent' : 'text';
  return 'unknown';
}

// ---------- spacing ----------

function discoverSpacing(visible: readonly ElementSnapshot[], cfg: RuleConfig): DiscoveredPatterns['spacing'] {
  const counts = new Map<number, number>();
  let total = 0;
  for (const el of visible) {
    const { padding, margin, gap } = el.styles;
    for (const v of [...parsePxList(padding), ...parsePxList(margin), ...parsePxList(gap)]) {
      const px = Math.abs(v);
      if (px === 0) continue;
      counts.set(px, (counts.get(px) ?? 0) + 1);
      total++;
    }
  }
  if (total === 0) return { base: null, coverage: 0, scale: [] };

  // Tolerance is +-1 px, but never more than an eighth of the base. A looser rule lets small bases
  // "explain" almost any integer (base 4 with +-1 px covers 75% of random values, base 2 covers all).
  const coverageOf = (base: number): number => {
    const tol = Math.min(cfg.spacingTolerancePx, base / 8);
    let hit = 0;
    for (const [px, n] of counts) {
      const off = Math.abs(px - Math.round(px / base) * base);
      if (off <= tol + 1e-9) hit += n;
    }
    return hit / total;
  };

  const bases = [...cfg.spacingBaseCandidates].sort((a, b) => b - a); // largest base that explains enough wins
  let base: number | null = null;
  let coverage = 0;
  for (const b of bases) {
    const c = coverageOf(b);
    if (c >= cfg.spacingBaseCoverage) {
      base = b;
      coverage = c;
      break;
    }
    coverage = Math.max(coverage, c);
  }

  const scale = [...counts.entries()]
    .filter(([, n]) => n / total >= cfg.scaleMinShare)
    .map(([px]) => px)
    .sort((a, b) => a - b)
    .slice(0, cfg.scaleMaxValues);
  return { base, coverage: round(coverage, 3), scale };
}

// ---------- type scale ----------

function linearFit(xs: number[], ys: number[]): { slope: number; r2: number } {
  const n = xs.length;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) {
    sxy += (xs[i]! - mx) * (ys[i]! - my);
    sxx += (xs[i]! - mx) ** 2;
    syy += (ys[i]! - my) ** 2;
  }
  const slope = sxx === 0 ? 0 : sxy / sxx;
  const r2 = syy === 0 ? 1 : (sxy * sxy) / (sxx * syy);
  return { slope, r2 };
}

function discoverTypeScale(textBearing: readonly ElementSnapshot[], cfg: RuleConfig): DiscoveredPatterns['typeScale'] {
  const tuples = new Map<string, { fontSize: number; fontWeight: number; lineHeight: number; count: number }>();
  for (const el of textBearing) {
    const fontSize = parsePx(el.styles.fontSize);
    if (fontSize === null || fontSize <= 0) continue;
    const fontWeight = Number.parseInt(el.styles.fontWeight, 10) || 400;
    const lineHeight = lineHeightPx(el.styles.lineHeight, fontSize);
    const key = `${fontSize}|${fontWeight}|${lineHeight}`;
    const t = tuples.get(key);
    if (t) t.count++;
    else tuples.set(key, { fontSize: round(fontSize, 2), fontWeight, lineHeight, count: 1 });
  }
  const steps = [...tuples.values()].sort((a, b) => a.fontSize - b.fontSize || a.fontWeight - b.fontWeight);

  // Sizes within a few percent of each other (14px vs 14.4px) are one step of the scale.
  const sizes: number[] = [];
  for (const s of [...new Set(steps.map((x) => x.fontSize))]) {
    const last = sizes[sizes.length - 1];
    if (last === undefined || s / last - 1 > cfg.typeScaleMergeShare) sizes.push(s);
  }
  if (sizes.length < 3) return { ratio: null, fit: 0, steps };

  const logs = sizes.map((s) => Math.log(s));
  const { slope, r2 } = linearFit(logs.map((_, i) => i), logs);
  // A modular scale has roughly equal log-gaps. Rank regression alone accepts any rising set.
  const gaps = logs.slice(1).map((l, i) => l - logs[i]!).sort((a, b) => a - b);
  const median = gaps[Math.floor(gaps.length / 2)]!;
  const regular = gaps.every((g) => g <= median * cfg.typeScaleMaxGapRatio && g >= median / cfg.typeScaleMaxGapRatio);
  return { ratio: r2 >= cfg.typeScaleMinR2 && regular ? round(Math.exp(slope), 3) : null, fit: round(r2, 3), steps };
}

// ---------- fonts & radii ----------

function discoverFonts(textBearing: readonly ElementSnapshot[]): DiscoveredPatterns['fontFamilies'] {
  const counts = new Map<string, number>();
  for (const el of textBearing) {
    const f = firstFontFamily(el.styles.fontFamily);
    if (f) counts.set(f, (counts.get(f) ?? 0) + 1);
  }
  return [...counts.entries()].map(([family, count]) => ({ family, count })).sort((a, b) => b.count - a.count || a.family.localeCompare(b.family));
}

function discoverRadii(visible: readonly ElementSnapshot[], cfg: RuleConfig): DiscoveredPatterns['radii'] {
  const counts = new Map<number, number>();
  for (const el of visible) {
    const first = parsePxList(el.styles.borderRadius)[0];
    if (first && first > 0) counts.set(first, (counts.get(first) ?? 0) + 1);
  }
  // Values within radiusMergePx are merged into the smaller one, scanning in ascending order.
  const merged: Array<{ value: number; count: number }> = [];
  for (const [value, count] of [...counts.entries()].sort((a, b) => a[0] - b[0])) {
    const last = merged[merged.length - 1];
    if (last && value - last.value <= cfg.radiusMergePx) last.count += count;
    else merged.push({ value, count });
  }
  return merged.sort((a, b) => b.count - a.count || a.value - b.value);
}

// ---------- entry point ----------

export function discoverPatterns(elements: readonly ElementSnapshot[], cfg: RuleConfig, variants: Variants = NO_VARIANTS): DiscoveredPatterns {
  const visible = elements.filter((e) => e.visible);
  const textBearing = visible.filter((e) => e.textLength > 0);
  return {
    isSuggestionOnly: true,
    palette: discoverPalette(visible, cfg),
    spacing: discoverSpacing(visible, cfg),
    typeScale: discoverTypeScale(textBearing, cfg),
    fontFamilies: discoverFonts(textBearing),
    radii: discoverRadii(visible, cfg),
    variants,
  };
}
