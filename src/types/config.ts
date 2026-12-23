// PLAN §8 thresholds, §12 scoring, §9 exclusions. Thresholds live here, never inline.
import type { Confidence, RuleCategory, Severity } from './audit';
import type { TokenSet } from './tokens';

export interface RuleConfig {
  paletteMergeDeltaE: number; // §8.1
  paletteAccentChroma: number; // OKLCH chroma at/above which a color is an accent
  paletteNeutralChroma: number; // below this a color is neutral
  rolePredominance: number; // share of one usage kind needed to assign a role
  paletteMaxCandidates: number; // heaviest colors considered for clustering
  paletteOutputMax: number;
  scaleMinShare: number; // spacing values below this share are left out of the reported scale
  scaleMaxValues: number;
  spacingBaseCandidates: number[];
  spacingBaseCoverage: number;
  spacingTolerancePx: number;
  typeScaleMinR2: number;
  typeScaleMergeShare: number; // sizes within this relative distance count as one step
  typeScaleMaxGapRatio: number; // each log-gap must be within [median/x, median*x]
  radiusMergePx: number;
  variantColorDeltaE: number; // §8.5
  clusterMinMembers: number;
  clusterModeShare: number;
  linkButtonMinPadding: number; // §8.5: an <a> with at least this padding on both axes may be a button
  linkButtonMaxHeight: number; // a link taller than this is a card or nav block, not a button
  lengthRoundTo: number; // lengths are compared after rounding to this many px
  buttonSizeBuckets: { smMax: number; mdMax: number }; // height px
  cardMinPadding: number;
  cardMinWidth: number;
  cardMinRadius: number;
  cardSiblingBoost: number;
  badgeMaxHeight: number;
  badgeMaxText: number;
  maxFontFamilies: number; // §8.8
  minBodyLineHeight: number;
  scaleCoverageForLikely: number;
  overflowTolerancePx: number; // §8.4: sub-pixel rounding is not overflow
  mobileMaxWidth: number; // viewport width at or below which fixed/sticky obstruction is checked
  issueElementCap: number; // max element ids / selectors listed on one issue
  promptElementsPerIssue: number; // elements described in detail per issue in an AI prompt
  promptTokensPerIssue: number; // PLAN §11.2: about 350 tokens per issue
  promptClusterOutliers: number; // outliers listed per component group (batched)
  nestedScrollMinViewportShare: number; // §8.4
  fixedObstructionShare: number;
  criticalOverflowViewportShare: number;
  contrastAA: number; // WCAG AA, normal text
  contrastAALarge: number; // WCAG AA, large text
  largeTextPx: number; // 18pt
  largeBoldTextPx: number; // 14pt, needs weight >= 700
  axeChunkSize: number; // §5.2: elements per axe run
  contrastCriticalNormal: number; // §8.3
  contrastCriticalLarge: number;
  targetSizeMin: number;
  targetSizeMobile: number;
  mutationDebounceMs: number; // §9.3
  liveAxeMaxElements: number; // §9.3: above this, accessibility is not rechecked after each change
  sliceBudgetMs: number; // §9.1
  /** Viewport-first scanning: an element counts as "on screen" if it comes within this many px of the viewport. */
  viewportMarginPx: number;
  /** Pages with at most this many elements are scanned in one pass; the viewport pass already covers them. */
  viewportFirstMinElements: number;
  /** Rules that are muted by default (precision below target). */
  mutedRules: string[];
  /** The design tokens the person imported or adopted (§8.2 tier 3). Null: none, so the off-token checks do not run. */
  tokenSet: TokenSet | null;
}

export const DEFAULT_RULE_CONFIG: RuleConfig = {
  paletteMergeDeltaE: 2.3,
  paletteAccentChroma: 0.08,
  paletteNeutralChroma: 0.04,
  rolePredominance: 0.5,
  paletteMaxCandidates: 400,
  paletteOutputMax: 32,
  scaleMinShare: 0.01,
  scaleMaxValues: 16,
  spacingBaseCandidates: [2, 4, 6, 8],
  spacingBaseCoverage: 0.8,
  spacingTolerancePx: 1,
  typeScaleMinR2: 0.9,
  typeScaleMergeShare: 0.03,
  typeScaleMaxGapRatio: 2.5,
  radiusMergePx: 1,
  variantColorDeltaE: 5,
  clusterMinMembers: 4,
  clusterModeShare: 0.6,
  linkButtonMinPadding: 6,
  linkButtonMaxHeight: 64,
  lengthRoundTo: 0.5,
  buttonSizeBuckets: { smMax: 32, mdMax: 44 },
  cardMinPadding: 12,
  cardMinWidth: 160,
  cardMinRadius: 4,
  cardSiblingBoost: 3,
  badgeMaxHeight: 28,
  badgeMaxText: 20,
  maxFontFamilies: 3,
  minBodyLineHeight: 1.2,
  scaleCoverageForLikely: 0.8,
  overflowTolerancePx: 1,
  mobileMaxWidth: 768,
  issueElementCap: 25,
  promptElementsPerIssue: 3,
  promptTokensPerIssue: 350,
  promptClusterOutliers: 8,
  nestedScrollMinViewportShare: 0.5,
  fixedObstructionShare: 0.25,
  criticalOverflowViewportShare: 0.3,
  contrastAA: 4.5,
  contrastAALarge: 3,
  largeTextPx: 24,
  largeBoldTextPx: 18.66,
  axeChunkSize: 600,
  contrastCriticalNormal: 3,
  contrastCriticalLarge: 2,
  targetSizeMin: 24,
  targetSizeMobile: 44,
  mutationDebounceMs: 400,
  // Measured: each axe run costs about half a second on a 5,000-element page, however small the part checked, so larger pages are not rechecked live.
  liveAxeMaxElements: 1500,
  sliceBudgetMs: 8,
  viewportMarginPx: 200,
  viewportFirstMinElements: 1500,
  // Measured precision below the PLAN §3 target on the eval corpus: it flagged a hand-picked, clean type scale and a caption size. Turn on in settings once it is better.
  mutedRules: ['typography/off-scale-font-size'],
  tokenSet: null,
};

/** PLAN §12 */
export interface ScoringConfig {
  base: Record<Severity, number>;
  confidenceMult: Record<Confidence, number>;
  /** The most one rule can take off its category, by the highest severity among its issues. A warning cannot cost as much as a critical failure. */
  ruleCap: Record<Severity, number>;
  weights: Record<RuleCategory, number>;
  criticalCaps: {
    enabled: boolean;
    accessibility: { one: number; many: number };
    layout: { one: number; many: number };
  };
}

export const DEFAULT_SCORING_CONFIG: ScoringConfig = {
  base: { critical: 25, warning: 8, info: 2 },
  confidenceMult: { definite: 1.0, likely: 0.6, heuristic: 0.3 },
  ruleCap: { critical: 30, warning: 15, info: 6 },
  weights: {
    accessibility: 0.3,
    'layout-responsive': 0.2,
    'component-consistency': 0.2,
    'color-token': 0.1,
    typography: 0.1,
    'spacing-radius': 0.05,
    'ai-slop-heuristic': 0.05,
  },
  criticalCaps: {
    enabled: true,
    accessibility: { one: 70, many: 60 },
    layout: { one: 80, many: 72 },
  },
};

export interface Exclusions {
  selectors: string[]; // user-provided
  builtInSignatures: boolean;
}

