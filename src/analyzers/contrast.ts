// WCAG contrast math and the native fallback for closed shadow roots (PLAN §8.3). Pure.
// axe-core cannot enter a closed shadow root, so text inside one is checked here from the snapshot.
// Anything that cannot be decided from computed styles alone (images, gradients, filters, overlapping
// boxes) is returned as needs-review, never guessed.
import { converter, parse } from 'culori';
import type { AuditIssue, Severity } from '../types/audit';
import type { RuleConfig } from '../types/config';
import type { ElementSnapshot, FrameSnapshot } from '../types/snapshot';
import { memoize, parsePx, round } from './parse';

export interface Rgba {
  r: number; // 0..1
  g: number;
  b: number;
  a: number;
}

const toRgb = converter('rgb');

const NO_COLOR = Symbol('not a color'); // a null result must be cacheable too
const parseColorMemo = memoize<Rgba | typeof NO_COLOR>((css) => {
  const c = parse(css);
  if (!c) return NO_COLOR;
  const { r, g, b, alpha } = toRgb(c);
  const clamp = (n: number) => Math.min(1, Math.max(0, n));
  return { r: clamp(r), g: clamp(g), b: clamp(b), a: alpha ?? 1 };
});

/** Memoised by string. The returned object is shared, so treat it as read-only (nothing in the analyzers mutates it). */
export function parseColor(css: string): Rgba | null {
  const hit = parseColorMemo(css);
  return hit === NO_COLOR ? null : hit;
}

/** `top` painted over `bottom`. */
export function over(top: Rgba, bottom: Rgba): Rgba {
  const a = top.a + bottom.a * (1 - top.a);
  if (a === 0) return { r: 0, g: 0, b: 0, a: 0 };
  const mix = (t: number, b: number) => (t * top.a + b * bottom.a * (1 - top.a)) / a;
  return { r: mix(top.r, bottom.r), g: mix(top.g, bottom.g), b: mix(top.b, bottom.b), a };
}

function channel(v: number): number {
  return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}

export function luminance(c: Rgba): number {
  return 0.2126 * channel(c.r) + 0.7152 * channel(c.g) + 0.0722 * channel(c.b);
}

/** WCAG 2.x contrast ratio of two opaque colors. */
export function contrastRatio(a: Rgba, b: Rgba): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

export function toHex(c: Rgba): string {
  const h = (v: number) => Math.round(v * 255).toString(16).padStart(2, '0');
  return `#${h(c.r)}${h(c.g)}${h(c.b)}`;
}

/** Large text is >= 18pt (24px), or >= 14pt (18.66px) at weight 700 and up. */
export function isLargeText(fontSizePx: number, fontWeight: number, cfg: RuleConfig): boolean {
  return fontSizePx >= cfg.largeTextPx || (fontSizePx >= cfg.largeBoldTextPx && fontWeight >= 700);
}

/** PLAN §8.3 critical thresholds: normal text below 3:1, large text below 2:1. */
export function isCriticalContrast(ratio: number, large: boolean, cfg: RuleConfig): boolean {
  return ratio < (large ? cfg.contrastCriticalLarge : cfg.contrastCriticalNormal);
}

// ---------- closed-shadow-root fallback ----------

export const CLOSED_ROOT_CONTRAST_RULE = 'a11y/closed-root-contrast';

/** Elements axe cannot reach: inside a closed shadow root, or anywhere below one. */
export function unreachableByAxe(elements: readonly ElementSnapshot[]): Set<string> {
  const byId = new Map(elements.map((e) => [e.id, e] as const));
  const memo = new Map<string, boolean>();
  const check = (e: ElementSnapshot): boolean => {
    const known = memo.get(e.id);
    if (known !== undefined) return known;
    memo.set(e.id, false); // guards against a (malformed) parent cycle
    const parent = e.parentId ? byId.get(e.parentId) : undefined;
    const result = e.context === 'shadow-closed' || (parent ? check(parent) : false);
    memo.set(e.id, result);
    return result;
  };
  const out = new Set<string>();
  for (const e of elements) if (check(e)) out.add(e.id);
  return out;
}

type Verdict =
  | { kind: 'ok' }
  | { kind: 'fail'; ratio: number; required: number; large: boolean; fg: string; bg: string; fontSize: number }
  | { kind: 'review'; reason: ReviewReason };

type ReviewReason = 'background image or gradient' | 'backdrop filter' | 'overlapping positioned box' | 'unreadable color';

const POSITIONED = new Set(['absolute', 'fixed', 'sticky']);

function intersects(a: ElementSnapshot, b: ElementSnapshot): boolean {
  const ra = a.rectDoc;
  const rb = b.rectDoc;
  return ra.x < rb.x + rb.width && rb.x < ra.x + ra.width && ra.y < rb.y + rb.height && rb.y < ra.y + ra.height;
}

function judge(el: ElementSnapshot, byId: ReadonlyMap<string, ElementSnapshot>, overlays: readonly ElementSnapshot[], cfg: RuleConfig): Verdict | null {
  // Chain from the element up to the root of the composed tree.
  const chain: ElementSnapshot[] = [];
  const seen = new Set<string>();
  for (let n: ElementSnapshot | undefined = el; n && !seen.has(n.id); n = n.parentId ? byId.get(n.parentId) : undefined) {
    chain.push(n);
    seen.add(n.id);
  }
  // Opacity of a node applies to everything inside it, so accumulate from the top down.
  const cum: number[] = new Array<number>(chain.length).fill(1);
  let acc = 1;
  for (let i = chain.length - 1; i >= 0; i--) {
    acc *= Number(chain[i]!.styles.opacity);
    cum[i] = Number.isFinite(acc) ? acc : 1;
  }
  if (cum[0]! < 0.05) return null; // not really visible

  const fg = parseColor(el.styles.color);
  if (!fg) return { kind: 'review', reason: 'unreadable color' };

  // Walk up until a layer is opaque; layers above an opaque one are hidden behind it.
  const layers: Rgba[] = [];
  for (let i = 0; i < chain.length; i++) {
    const n = chain[i]!;
    if (n.styles.backdropFilter !== 'none') return { kind: 'review', reason: 'backdrop filter' };
    if (n.styles.backgroundImage !== 'none') return { kind: 'review', reason: 'background image or gradient' };
    const bg = parseColor(n.styles.backgroundColor);
    if (!bg) return { kind: 'review', reason: 'unreadable color' };
    const layer = { ...bg, a: bg.a * cum[i]! };
    if (layer.a > 0) layers.push(layer);
    if (layer.a >= 0.99) break;
  }
  if (overlays.some((o) => o.id !== el.id && !seen.has(o.id) && o.documentId === el.documentId && intersects(o, el))) {
    return { kind: 'review', reason: 'overlapping positioned box' };
  }

  // Paint bottom-up: the default (white) canvas, then each layer from the outermost to the element.
  let base: Rgba = { r: 1, g: 1, b: 1, a: 1 };
  for (let i = layers.length - 1; i >= 0; i--) base = over(layers[i]!, base);
  const text = over({ ...fg, a: fg.a * cum[0]! }, base);

  const fontSize = parsePx(el.styles.fontSize) ?? 16;
  const large = isLargeText(fontSize, Number.parseInt(el.styles.fontWeight, 10) || 400, cfg);
  const ratio = contrastRatio(text, base);
  const required = large ? cfg.contrastAALarge : cfg.contrastAA;
  if (ratio >= required) return { kind: 'ok' };
  return { kind: 'fail', ratio, required, large, fg: toHex(text), bg: toHex(base), fontSize };
}

export interface FallbackResult {
  issues: AuditIssue[];
  /** Text elements that were checked natively (reported as a11yCoverage.nativeFallbackElements). */
  checkedElements: number;
}

export function closedRootContrast(frames: readonly FrameSnapshot[], cfg: RuleConfig): FallbackResult {
  const issues: AuditIssue[] = [];
  let checked = 0;
  for (const frame of frames) {
    const unreachable = unreachableByAxe(frame.elements);
    if (unreachable.size === 0) continue;
    const byId = new Map(frame.elements.map((e) => [e.id, e] as const));
    const overlays = frame.elements.filter(
      (e) => e.visible && POSITIONED.has(e.positioning.position) && (e.styles.backgroundImage !== 'none' || (parseColor(e.styles.backgroundColor)?.a ?? 0) > 0.05),
    );
    const fails: Array<{ el: ElementSnapshot; v: Extract<Verdict, { kind: 'fail' }> }> = [];
    const reviews = new Map<ReviewReason, ElementSnapshot[]>();
    for (const el of frame.elements) {
      if (!unreachable.has(el.id) || !el.visible || el.textLength === 0) continue;
      const v = judge(el, byId, overlays, cfg);
      if (!v) continue;
      checked++;
      if (v.kind === 'fail') fails.push({ el, v });
      else if (v.kind === 'review') reviews.set(v.reason, [...(reviews.get(v.reason) ?? []), el]);
    }
    issues.push(...failIssues(fails, cfg), ...reviewIssues(reviews, cfg));
  }
  return { issues, checkedElements: checked };
}

const BASE = {
  source: 'native' as const,
  category: 'accessibility' as const,
  helpUrl: 'https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html',
};

function failIssues(fails: ReadonlyArray<{ el: ElementSnapshot; v: Extract<Verdict, { kind: 'fail' }> }>, cfg: RuleConfig): AuditIssue[] {
  const out: AuditIssue[] = [];
  for (const critical of [true, false]) {
    const group = fails.filter(({ v }) => isCriticalContrast(v.ratio, v.large, cfg) === critical);
    if (group.length === 0) continue;
    const worst = group.reduce((a, b) => (b.v.ratio < a.v.ratio ? b : a));
    const severity: Severity = critical ? 'critical' : 'warning';
    const els = group.map((g) => g.el);
    out.push({
      dedupeKey: `${CLOSED_ROOT_CONTRAST_RULE}::${critical ? 'critical' : 'standard'}::all`,
      ruleId: CLOSED_ROOT_CONTRAST_RULE,
      ...BASE,
      severity,
      ...(critical ? { criticalDomain: 'accessibility' as const } : {}),
      confidence: 'likely',
      outcome: 'fail',
      title: 'Text inside a closed shadow root has insufficient color contrast',
      explanation: `axe-core cannot enter closed shadow roots, so this was measured from computed styles. ${group.length === 1 ? 'One text element' : `${group.length} text elements`} fall${group.length === 1 ? 's' : ''} short of WCAG AA; the worst is ${round(worst.v.ratio, 2)}:1 (needs ${worst.v.required}:1).`,
      evidence: { ratio: `${round(worst.v.ratio, 2)}:1`, required: `${worst.v.required}:1`, fg: worst.v.fg, bg: worst.v.bg, fontSize: `${worst.v.fontSize}px`, textSize: worst.v.large ? 'large' : 'normal' },
      occurrenceCount: group.length,
      elementIds: els.slice(0, cfg.issueElementCap).map((e) => e.id),
      selectors: els.slice(0, cfg.issueElementCap).map((e) => e.selector),
      currentValue: `${round(worst.v.ratio, 2)}:1`,
      expectedValue: `>= ${worst.v.required}:1`,
      fix: `Change the text color or its background so the contrast is at least ${worst.v.required}:1 (currently ${worst.v.fg} on ${worst.v.bg}); darken the text or lighten the background.`,
    });
  }
  return out;
}

function reviewIssues(reviews: ReadonlyMap<ReviewReason, readonly ElementSnapshot[]>, cfg: RuleConfig): AuditIssue[] {
  return [...reviews.entries()].map(([reason, els]) => ({
    dedupeKey: `${CLOSED_ROOT_CONTRAST_RULE}::review::${reason.replace(/\W+/g, '-')}`,
    ruleId: CLOSED_ROOT_CONTRAST_RULE,
    ...BASE,
    severity: 'info' as const,
    confidence: 'heuristic' as const,
    outcome: 'needs-review' as const,
    title: `Contrast of text in a closed shadow root needs a manual check (${reason})`,
    explanation: `${els.length === 1 ? 'One text element' : `${els.length} text elements`} inside a closed shadow root sit${els.length === 1 ? 's' : ''} on a ${reason}, which cannot be resolved from computed styles, so no verdict was made.`,
    evidence: { reason },
    occurrenceCount: els.length,
    elementIds: els.slice(0, cfg.issueElementCap).map((e) => e.id),
    selectors: els.slice(0, cfg.issueElementCap).map((e) => e.selector),
    currentValue: 'unknown',
    expectedValue: `>= ${cfg.contrastAA}:1`,
    fix: 'Check the contrast of this text in DevTools (Accessibility pane or the color picker) against the rendered background.',
  }));
}
