// Spacing and corner-radius checks (PLAN §8.8): values that sit off the page's own grid. Pure: snapshots in, issues out.
import type { RuleConfig } from '../types/config';
import type { ElementSnapshot } from '../types/snapshot';
import type { DiscoveredPatterns } from '../types/tokens';
import { makeNativeIssue } from './native-issue';
import { parsePxList, round } from './parse';
import type { CategoryAnalysis } from './typography';

export const SPACING_RULES = {
  offGrid: 'spacing/off-grid-value',
  radius: 'radius/off-scale',
} as const;

/** 1px and 2px values are borders, hairlines and optical nudges rather than layout spacing. */
const MIN_SPACING_PX = 3;
/** Larger computed values are almost always auto-centering margins or a fixed layout width, not a spacing choice. */
const MAX_SPACING_PX = 160;
/**
 * A grid this coarse is used with a half step for tight gaps (4px on an 8px grid: a label and its input). Only that one value is
 * accepted: 12px or 20px on the same grid are still reported.
 */
const HALF_STEP_MIN_BASE = 8;
const HALF_STEP_TOLERANCE = 0.5;
/** An off-grid value must appear on at least this many elements before it is worth reporting. */
const MIN_ELEMENTS = 2;
const MAX_ISSUES = 5;
/** A radius this large is a pill or a circle, which is a shape rather than a step on the radius scale. */
const FULL_RADIUS_PX = 100;
const CORE_RADIUS_SHARE = 0.1;
const RARE_RADIUS_SHARE = 0.05;
const MIN_RADIUS_ELEMENTS = 4;

function spacingValues(e: ElementSnapshot): number[] {
  const { padding, margin, gap } = e.styles;
  return [...parsePxList(padding), ...parsePxList(margin), ...parsePxList(gap)].map(Math.abs).filter((v) => v >= MIN_SPACING_PX && v <= MAX_SPACING_PX);
}

function offGrid(visible: readonly ElementSnapshot[], discovered: DiscoveredPatterns, cfg: RuleConfig): CategoryAnalysis {
  const base = discovered.spacing.base;
  if (base === null) return { issues: [], applicableChecks: 0 }; // no grid to hold the page to
  const tol = Math.min(cfg.spacingTolerancePx, base / 8) + 1e-9;
  const off = new Map<number, ElementSnapshot[]>();
  for (const e of visible) {
    for (const v of new Set(spacingValues(e))) {
      if (Math.abs(v - Math.round(v / base) * base) <= tol) continue;
      if (base >= HALF_STEP_MIN_BASE && Math.abs(v - base / 2) <= HALF_STEP_TOLERANCE) continue;
      const list = off.get(v);
      if (list) list.push(e);
      else off.set(v, [e]);
    }
  }
  const issues = [...off.entries()]
    .filter(([, els]) => els.length >= MIN_ELEMENTS)
    .sort((a, b) => b[1].length - a[1].length || a[0] - b[0])
    .slice(0, MAX_ISSUES)
    .map(([v, els]) => {
      const nearest = Math.max(base, Math.round(v / base) * base);
      return makeNativeIssue({
        ruleId: SPACING_RULES.offGrid, category: 'spacing-radius', group: 'spacing', severity: 'info', confidence: 'likely',
        title: `${round(v, 2)}px spacing is off the page's ${base}px grid`,
        explanation: `${Math.round(discovered.spacing.coverage * 100)}% of the page's padding, margin and gap values sit on a ${base}px grid. ${els.length} element${els.length === 1 ? ' uses' : 's use'} ${round(v, 2)}px, which does not, so the spacing looks slightly uneven next to its neighbours.`,
        evidence: { value: `${round(v, 2)}px`, grid: `${base}px`, coverage: `${Math.round(discovered.spacing.coverage * 100)}%`, nearest: `${nearest}px` },
        elements: els, currentValue: `${round(v, 2)}px`, expectedValue: `${nearest}px (a multiple of ${base}px)`,
        fix: `Change ${round(v, 2)}px to ${nearest}px, or to the nearest value on your spacing scale, and define the scale once as spacing tokens.`,
      }, cfg);
    });
  return { issues, applicableChecks: 1 };
}

function radii(visible: readonly ElementSnapshot[], discovered: DiscoveredPatterns, cfg: RuleConfig): CategoryAnalysis {
  const steps = discovered.radii.filter((r) => r.value < FULL_RADIUS_PX);
  const total = steps.reduce((s, r) => s + r.count, 0);
  if (total < MIN_RADIUS_ELEMENTS) return { issues: [], applicableChecks: 0 };

  const core = steps.filter((r) => r.count / total >= CORE_RADIUS_SHARE);
  if (core.length === 0) return { issues: [], applicableChecks: 1 };
  const rare = steps.filter((r) => r.count / total < RARE_RADIUS_SHARE && !core.some((c) => Math.abs(c.value - r.value) <= cfg.radiusMergePx));
  if (rare.length === 0) return { issues: [], applicableChecks: 1 };

  const rareValues = new Set(rare.map((r) => r.value));
  const elements = visible.filter((e) => {
    const first = parsePxList(e.styles.borderRadius)[0];
    return first !== undefined && [...rareValues].some((v) => Math.abs(v - first) <= cfg.radiusMergePx);
  });
  const scale = core.map((r) => `${round(r.value, 1)}px`).join(', ');
  const odd = rare.map((r) => `${round(r.value, 1)}px`).join(', ');
  return {
    applicableChecks: 1,
    issues: [makeNativeIssue({
      ruleId: SPACING_RULES.radius, category: 'spacing-radius', group: 'page', severity: 'info', confidence: 'heuristic',
      title: `${rare.length} corner radius value${rare.length === 1 ? '' : 's'} used only rarely`,
      explanation: `Most rounded corners use ${scale}. ${elements.length} element${elements.length === 1 ? ' uses' : 's use'} ${odd} instead, which may be a leftover or a one-off. This is a hint rather than a certainty, because a different radius is sometimes deliberate.`,
      evidence: { commonRadii: scale, rareRadii: odd },
      elements, currentValue: odd, expectedValue: `one of ${scale}`,
      fix: `If these are not deliberate, switch them to one of ${scale} and define the radius scale once as tokens.`,
    }, cfg)],
  };
}

export function analyzeSpacing(elements: readonly ElementSnapshot[], discovered: DiscoveredPatterns, cfg: RuleConfig): CategoryAnalysis {
  const visible = elements.filter((e) => e.visible);
  const parts = [offGrid(visible, discovered, cfg), radii(visible, discovered, cfg)];
  return { issues: parts.flatMap((p) => p.issues), applicableChecks: parts.reduce((s, p) => s + p.applicableChecks, 0) };
}
