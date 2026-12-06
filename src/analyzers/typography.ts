// Typography checks (PLAN §8.8): font families, body line-height and off-scale font sizes. Pure: snapshots in, issues out.
import type { AuditIssue } from '../types/audit';
import type { RuleConfig } from '../types/config';
import type { ElementSnapshot } from '../types/snapshot';
import type { DiscoveredPatterns } from '../types/tokens';
import { makeNativeIssue } from './native-issue';
import { firstFontFamily, lineHeightPx, parsePx, round } from './parse';

export const TYPOGRAPHY_RULES = {
  families: 'typography/too-many-font-families',
  lineHeight: 'typography/tight-line-height',
  offScale: 'typography/off-scale-font-size',
} as const;

/** Body text: a run of prose, not a label. Shorter strings and large display text are left to the scale check. */
const BODY_MIN_TEXT = 40;
const BODY_MAX_FONT_PX = 24;
/** A block at least this many line-heights tall holds two or more lines of text. */
const TWO_LINES = 1.8;
/** A size this close (relative) to a step of the page's own scale counts as on the scale. */
const OFF_SCALE_TOLERANCE = 0.06;
/** Code and icon fonts are a legitimate second or third family, so they are not counted against the page. */
const SPECIAL_FAMILY = /mono|code|consolas|courier|menlo|icon|awesome|glyph|symbol|emoji/i;
const MIN_FAMILY_ELEMENTS = 2;
const MIN_FAMILY_SHARE = 0.01;
const MIN_CORE_STEPS = 3;

export interface CategoryAnalysis {
  issues: AuditIssue[];
  /** Rule-level checks that had something to evaluate on this page. */
  applicableChecks: number;
}

function families(textBearing: readonly ElementSnapshot[], discovered: DiscoveredPatterns, cfg: RuleConfig): { issues: AuditIssue[]; applicable: boolean } {
  const total = textBearing.length;
  const significant = discovered.fontFamilies.filter((f) => f.count >= MIN_FAMILY_ELEMENTS && f.count / total >= MIN_FAMILY_SHARE && !SPECIAL_FAMILY.test(f.family));
  if (significant.length === 0) return { issues: [], applicable: false };
  if (significant.length <= cfg.maxFontFamilies) return { issues: [], applicable: true };

  const extra = new Set(significant.slice(cfg.maxFontFamilies).map((f) => f.family)); // the least used ones
  const elements = textBearing.filter((e) => extra.has(firstFontFamily(e.styles.fontFamily) ?? ''));
  const names = significant.map((f) => f.family);
  return {
    applicable: true,
    issues: [makeNativeIssue({
      ruleId: TYPOGRAPHY_RULES.families, category: 'typography', group: 'page', severity: 'warning', confidence: 'likely',
      title: `${significant.length} font families are in use`,
      explanation: `The page uses ${significant.length} text font families (${names.join(', ')}). More than ${cfg.maxFontFamilies} usually means styles were added without a shared type system, and each extra family adds download weight and visual noise.`,
      evidence: { families: names.join(', '), count: String(significant.length), allowed: String(cfg.maxFontFamilies) },
      elements, currentValue: `${significant.length} font families`, expectedValue: `at most ${cfg.maxFontFamilies}`,
      fix: `Pick one family for body and headings (a second only for display or code) and define it once as a font token or CSS variable. Remove or replace ${[...extra].join(', ')}.`,
    }, cfg)],
  };
}

function lineHeights(textBearing: readonly ElementSnapshot[], cfg: RuleConfig): { issues: AuditIssue[]; applicable: boolean } {
  const body = textBearing.filter((e) => {
    const size = parsePx(e.styles.fontSize);
    if (e.textLength < BODY_MIN_TEXT || size === null || size <= 0 || size > BODY_MAX_FONT_PX) return false;
    return e.rectDoc.height >= lineHeightPx(e.styles.lineHeight, size) * TWO_LINES;
  });
  if (body.length === 0) return { issues: [], applicable: false };

  const tight = body.filter((e) => {
    const size = parsePx(e.styles.fontSize)!;
    return lineHeightPx(e.styles.lineHeight, size) / size < cfg.minBodyLineHeight;
  });
  if (tight.length === 0) return { issues: [], applicable: true };

  const ratios = tight.map((e) => lineHeightPx(e.styles.lineHeight, parsePx(e.styles.fontSize)!) / parsePx(e.styles.fontSize)!);
  const lowest = round(Math.min(...ratios), 2);
  return {
    applicable: true,
    issues: [makeNativeIssue({
      ruleId: TYPOGRAPHY_RULES.lineHeight, category: 'typography', group: 'body', severity: 'warning', confidence: 'likely',
      title: 'Body text lines are packed too tightly',
      explanation: `${tight.length} paragraph${tight.length === 1 ? '' : 's'} of body text use a line-height under ${cfg.minBodyLineHeight} (as low as ${lowest}). Lines this close touch ascenders and descenders and are hard to track, especially for readers with dyslexia or low vision.`,
      evidence: { lowestLineHeight: String(lowest), minimum: String(cfg.minBodyLineHeight) },
      elements: tight, currentValue: `line-height ${lowest}`, expectedValue: `at least ${cfg.minBodyLineHeight}, usually 1.4 to 1.6 for body text`,
      fix: 'Set line-height: 1.5 on body text (a unitless value so it scales with the font size) and keep tighter values for large headings only.',
    }, cfg)],
  };
}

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
  return { slope: sxx === 0 ? 0 : sxy / sxx, r2: syy === 0 ? 1 : (sxy * sxy) / (sxx * syy) };
}

interface Step { size: number; count: number }

/** Sizes within a few percent of each other (14px, 14.4px) are one step, counted together under the most used size. */
function mergeSizes(textBearing: readonly ElementSnapshot[], cfg: RuleConfig): { steps: Step[]; sizeOf: Map<string, number> } {
  const counts = new Map<number, number>();
  for (const e of textBearing) {
    const px = parsePx(e.styles.fontSize);
    if (px !== null && px > 0) counts.set(round(px, 2), (counts.get(round(px, 2)) ?? 0) + 1);
  }
  const sorted = [...counts.entries()].sort((a, b) => a[0] - b[0]);
  const steps: Step[] = [];
  const stepOfSize = new Map<number, Step>();
  for (const [size, count] of sorted) {
    const last = steps[steps.length - 1];
    if (last && size / last.size - 1 <= cfg.typeScaleMergeShare) {
      last.count += count;
      if (count > (counts.get(last.size) ?? 0)) last.size = size;
      stepOfSize.set(size, last);
    } else {
      const s = { size, count };
      steps.push(s);
      stepOfSize.set(size, s);
    }
  }
  const sizeOf = new Map<string, number>();
  for (const e of textBearing) {
    const px = parsePx(e.styles.fontSize);
    if (px !== null && px > 0) sizeOf.set(e.id, stepOfSize.get(round(px, 2))!.size);
  }
  return { steps, sizeOf };
}

function offScale(textBearing: readonly ElementSnapshot[], cfg: RuleConfig): { issues: AuditIssue[]; applicable: boolean } {
  const { steps, sizeOf } = mergeSizes(textBearing, cfg);
  const total = steps.reduce((s, x) => s + x.count, 0);
  if (total === 0) return { issues: [], applicable: false };

  // The core is the fewest sizes that carry most of the text. If those follow a modular scale, the rest are judged against it.
  const byUse = [...steps].sort((a, b) => b.count - a.count || a.size - b.size);
  const core: Step[] = [];
  let covered = 0;
  for (const s of byUse) {
    core.push(s);
    covered += s.count;
    if (covered / total >= cfg.scaleCoverageForLikely) break;
  }
  core.sort((a, b) => a.size - b.size);
  if (core.length < MIN_CORE_STEPS) return { issues: [], applicable: false };

  const logs = core.map((s) => Math.log(s.size));
  const { slope, r2 } = linearFit(logs.map((_, i) => i), logs);
  const gaps = logs.slice(1).map((l, i) => l - logs[i]!).sort((a, b) => a - b);
  const median = gaps[Math.floor(gaps.length / 2)]!;
  const regular = gaps.every((g) => g <= median * cfg.typeScaleMaxGapRatio && g >= median / cfg.typeScaleMaxGapRatio);
  if (r2 < cfg.typeScaleMinR2 || !regular || slope <= 0) return { issues: [], applicable: false };

  const ratio = Math.exp(slope);
  const anchor = core[0]!.size;
  const coreSizes = new Set(core.map((s) => s.size));
  const off = new Map<number, ElementSnapshot[]>();
  for (const e of textBearing) {
    const size = sizeOf.get(e.id);
    if (size === undefined || coreSizes.has(size)) continue;
    const k = Math.round(Math.log(size / anchor) / slope);
    const expected = anchor * ratio ** k;
    if (Math.abs(size / expected - 1) <= OFF_SCALE_TOLERANCE) continue;
    const list = off.get(size);
    if (list) list.push(e);
    else off.set(size, [e]);
  }
  if (off.size === 0) return { issues: [], applicable: true };

  const sizes = [...off.keys()].sort((a, b) => a - b);
  const elements = sizes.flatMap((s) => off.get(s)!);
  const scale = core.map((s) => `${round(s.size, 1)}px`).join(', ');
  return {
    applicable: true,
    issues: [makeNativeIssue({
      ruleId: TYPOGRAPHY_RULES.offScale, category: 'typography', group: 'page', severity: 'info',
      // Few steps make a loose scale, so a size between them is less clearly a mistake.
      confidence: core.length >= 4 ? 'likely' : 'heuristic',
      title: `${sizes.length} font size${sizes.length === 1 ? ' does' : 's do'} not fit the page's type scale`,
      explanation: `Most text (${Math.round((covered / total) * 100)}%) uses a consistent scale (${scale}, about ×${round(ratio, 2)} per step). ${elements.length} element${elements.length === 1 ? ' uses' : 's use'} ${sizes.map((s) => `${round(s, 1)}px`).join(', ')} instead, which sit between the steps.`,
      evidence: { scale, ratio: String(round(ratio, 2)), offScaleSizes: sizes.map((s) => `${round(s, 1)}px`).join(', ') },
      elements, currentValue: sizes.map((s) => `${round(s, 1)}px`).join(', '), expectedValue: `a size from the scale: ${scale}`,
      fix: `Move these to the nearest size in the scale (${scale}) and define the scale once as font-size tokens so new text cannot drift off it.`,
    }, cfg)],
  };
}

export function analyzeTypography(elements: readonly ElementSnapshot[], discovered: DiscoveredPatterns, cfg: RuleConfig): CategoryAnalysis {
  const textBearing = elements.filter((e) => e.visible && e.textLength > 0);
  if (textBearing.length === 0) return { issues: [], applicableChecks: 0 };
  const parts = [families(textBearing, discovered, cfg), lineHeights(textBearing, cfg), offScale(textBearing, cfg)];
  return { issues: parts.flatMap((p) => p.issues), applicableChecks: parts.filter((p) => p.applicable).length };
}
