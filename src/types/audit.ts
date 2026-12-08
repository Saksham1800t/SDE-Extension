// PLAN §6.2
import type { DiscoveredPatterns, ProvenanceSource } from './tokens';

export type Severity = 'critical' | 'warning' | 'info';
export type Confidence = 'definite' | 'likely' | 'heuristic';
export type Outcome = 'fail' | 'needs-review'; // needs-review is never scored

export type RuleCategory =
  | 'accessibility'
  | 'layout-responsive'
  | 'component-consistency'
  | 'color-token'
  | 'typography'
  | 'spacing-radius'
  | 'ai-slop-heuristic';

export const RULE_CATEGORIES: readonly RuleCategory[] = [
  'accessibility',
  'layout-responsive',
  'component-consistency',
  'color-token',
  'typography',
  'spacing-radius',
  'ai-slop-heuristic',
] as const;

export interface AuditIssue {
  dedupeKey: string; // `${ruleId}::${groupSignature}::${normalizedValue}`; stable across scans
  ruleId: string;
  source: 'native' | 'axe';
  category: RuleCategory;
  severity: Severity;
  criticalDomain?: 'accessibility' | 'layout';
  confidence: Confidence;
  outcome: Outcome;
  title: string;
  explanation: string; // Why flagged + exact score impact
  evidence: Record<string, string>;
  occurrenceCount: number;
  elementIds: string[];
  selectors: string[];
  currentValue: string;
  expectedValue?: string;
  fix: string; // Concrete CSS/Tailwind instruction
  helpUrl?: string;
}

export interface ComponentCluster {
  clusterId: string;
  componentType: 'button' | 'input' | 'select' | 'card' | 'badge';
  detectionConfidence: Confidence;
  sizeBucket: 'sm' | 'md' | 'lg';
  consistencyScore: number; // 0–100; clusters sorted ascending
  totalInstances: number;
  recommendedSpec: Record<string, { value: string; share: number }>;
  /** Members in the page's own frame, up to MAX_CLUSTER_MEMBERS: what the interaction-state check (PLAN §8.7b) is run on. */
  members?: Array<{ elementId: string; selector: string; /** The element draws its own text: no child element could be coloring it differently. */ ownText?: boolean }>;
  outliers: Array<{
    elementId: string;
    selector: string;
    sourceHint?: string;
    diffs: Record<string, { actual: string; expected: string }>;
  }>;
}

export interface CategoryScore {
  score: number | null; // null = not applicable (weight redistributed)
  weight: number;
  effectiveWeight: number;
  applicableChecks: number;
  failedChecks: number;
  deductions: number;
}

export interface AuditReport {
  schemaVersion: 3;
  url: string; // Query string and fragment stripped
  viewport: { label: 'mobile' | 'tablet' | 'desktop' | 'custom'; width: number; height: number; emulated: boolean };
  timestamp: number;
  score: number; // The ONE headline score (0–100)
  scoreExplanation: string[];
  categoryScores: Record<RuleCategory, CategoryScore>;
  criticalIssues: AuditIssue[];
  issues: AuditIssue[];
  needsReview: AuditIssue[];
  clusters: ComponentCluster[];
  discovered: DiscoveredPatterns; // Suggestions only (§8.1)
  coverage: {
    scannedElements: number;
    framesScanned: number;
    framesSkipped: Array<{ origin: string; reason: 'not-granted' | 'error' }>;
    closedShadowRootsScanned: number;
    excludedSubtrees: number;
    a11yCoverage: { axeElements: number; nativeFallbackElements: number };
    provenanceSource: ProvenanceSource;
    cdpFeatures: Array<'viewport' | 'matched-styles' | 'keyboard-walk' | 'listeners'>;
  };
  timing: { collectMs: number; axeMs: number; analyzeMs: number; totalMs: number };
}
