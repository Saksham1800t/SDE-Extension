// Orchestration (PLAN §5.2): snapshots in, a scored AuditReport out. Pure: no DOM, no chrome.*.
// Accessibility (step 12), tokens/typography/spacing (v0.2) and de-slop heuristics plug in here.
import type { AxeStage } from '../types/a11y';
import { EMPTY_AXE_STAGE } from '../types/a11y';
import type { HealthResult, ScanStats } from '../types/analysis';
import type { AuditReport } from '../types/audit';
import type { RuleConfig, ScoringConfig } from '../types/config';
import { DEFAULT_RULE_CONFIG, DEFAULT_SCORING_CONFIG } from '../types/config';
import type { FrameSnapshot } from '../types/snapshot';
import { normalizeAxe } from './a11y-normalize';
import { CLUSTER_PROPERTIES, clusterComponents } from './component-cluster';
import { closedRootContrast, unreachableByAxe } from './contrast';
import { discoverPatterns } from './discovery';
import { analyzeKeyboard } from './keyboard';
import { analyzeLayout, layoutApplicableChecks } from './layout';
import { analyzeSpacing } from './spacing';
import { analyzeTokens, type PageTokens } from './tokens';
import { analyzeTypography } from './typography';
import { collectPromptElements } from './prompt-elements';
import { computeScore } from './scoring';

export function computeStats(frames: readonly FrameSnapshot[]): ScanStats {
  let scanned = 0;
  let visible = 0;
  let closed = 0;
  let excluded = 0;
  for (const f of frames) {
    scanned += f.elements.length;
    for (const e of f.elements) if (e.visible) visible++;
    closed += f.closedShadowRootsScanned;
    excluded += f.excludedSubtrees;
  }
  return { scannedElements: scanned, visibleElements: visible, framesScanned: frames.length, closedShadowRootsScanned: closed, excludedSubtrees: excluded };
}

function viewportLabel(width: number): AuditReport['viewport']['label'] {
  if (width <= 0) return 'custom';
  if (width < 600) return 'mobile';
  if (width < 1024) return 'tablet';
  return 'desktop';
}

export interface AnalyzeOptions {
  config?: RuleConfig;
  scoring?: ScoringConfig;
  /** Time the collection phase took, measured by the panel. */
  collectMs?: number;
  /** Results of the streamed axe-core stage so far. */
  axe?: AxeStage;
  now?: () => number;
}

/** Frames other origins embed that no scanned frame covers: the origins a person could allow. */
function skippedFramesOf(frames: readonly FrameSnapshot[]): AuditReport['coverage']['framesSkipped'] {
  const scanned = new Set(frames.map((f) => f.origin));
  const seen = new Set<string>();
  for (const f of frames) for (const o of f.skippedFrames ?? []) if (!scanned.has(o)) seen.add(o);
  return [...seen].sort().map((origin) => ({ origin, reason: 'not-granted' as const }));
}

/** What the stylesheet index found across frames; the top frame's custom properties win when a name is defined twice. */
function pageTokensOf(frames: readonly FrameSnapshot[]): PageTokens {
  const withIndex = frames.filter((f) => f.stylesheets);
  const ordered = [...withIndex].sort((a, b) => a.frameId - b.frameId);
  const colorVars: Record<string, string> = {};
  for (const f of ordered.reverse()) Object.assign(colorVars, f.stylesheets!.colorVars);
  return { indexed: withIndex.length > 0, colorVars };
}

export function analyze(frames: readonly FrameSnapshot[], partial: boolean, opts: AnalyzeOptions = {}): HealthResult {
  const config = opts.config ?? DEFAULT_RULE_CONFIG;
  const now = opts.now ?? (() => Date.now());
  const start = now();

  const elements = frames.flatMap((f) => f.elements);
  const components = clusterComponents(elements, config);
  const discovered = discoverPatterns(elements, config, components.variants);

  // Muted rules (precision below target, PLAN §3) neither show up nor count.
  const muted = new Set(config.mutedRules);
  const axeStage = opts.axe ?? EMPTY_AXE_STAGE;
  const a11y = normalizeAxe(axeStage, elements, unreachableByAxe(elements), config);
  const fallback = closedRootContrast(frames, config);
  const typography = analyzeTypography(elements, discovered, config);
  const spacing = analyzeSpacing(elements, discovered, config);
  const pageTokens = pageTokensOf(frames);
  const tokens = analyzeTokens(elements, config, pageTokens);
  const keyboard = analyzeKeyboard(frames, config);
  const found = [...analyzeLayout(frames, config), ...components.issues, ...typography.issues, ...spacing.issues, ...tokens.issues, ...keyboard.issues, ...a11y.issues, ...fallback.issues].filter((i) => !muted.has(i.ruleId));
  const scored = computeScore(
    {
      issues: found,
      applicableChecks: {
        'layout-responsive': layoutApplicableChecks(frames, config),
        'component-consistency': components.analyzedClusters > 0 ? CLUSTER_PROPERTIES.length : 0,
        typography: typography.applicableChecks + (tokens.applicableChecks.typography ?? 0),
        'spacing-radius': spacing.applicableChecks + (tokens.applicableChecks['spacing-radius'] ?? 0),
        'color-token': tokens.applicableChecks['color-token'] ?? 0,
        // Rules axe decided on, plus the native contrast check when closed shadow roots hold text.
        accessibility: a11y.applicableChecks + keyboard.applicableChecks + (fallback.checkedElements > 0 ? 1 : 0),
      },
    },
    opts.scoring ?? DEFAULT_SCORING_CONFIG,
  );

  const top = frames.find((f) => f.frameId === 0) ?? frames[0];
  const stats = computeStats(frames);
  const analyzeMs = now() - start;
  const collectMs = opts.collectMs ?? 0;

  const report: AuditReport = {
    schemaVersion: 3,
    url: top?.url ?? '',
    viewport: { label: viewportLabel(top?.viewport.width ?? 0), width: top?.viewport.width ?? 0, height: top?.viewport.height ?? 0, emulated: false },
    timestamp: now(),
    score: scored.score,
    scoreExplanation: scored.scoreExplanation,
    categoryScores: scored.categoryScores,
    criticalIssues: scored.issues.filter((i) => i.outcome === 'fail' && i.severity === 'critical'),
    issues: scored.issues.filter((i) => i.outcome === 'fail' && i.severity !== 'critical'),
    needsReview: scored.issues.filter((i) => i.outcome === 'needs-review'),
    clusters: components.clusters,
    discovered,
    coverage: {
      scannedElements: stats.scannedElements,
      framesScanned: stats.framesScanned,
      framesSkipped: skippedFramesOf(frames),
      closedShadowRootsScanned: stats.closedShadowRootsScanned,
      excludedSubtrees: stats.excludedSubtrees,
      a11yCoverage: { axeElements: a11y.axeElements, nativeFallbackElements: fallback.checkedElements },
      provenanceSource: pageTokens.indexed ? 'stylesheet-index' : config.tokenSet ? 'value-match' : 'unknown',
      cdpFeatures: [],
    },
    timing: { collectMs, axeMs: axeStage.axeMs, analyzeMs, totalMs: collectMs + axeStage.axeMs + analyzeMs },
  };
  const promptElements = collectPromptElements([...report.criticalIssues, ...report.issues], report.clusters, elements, config);
  return { partial, report, stats, a11yStatus: axeStage.status, promptElements };
}
