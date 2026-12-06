// PLAN §14 (v0.5): a saved summary of one finished scan, kept in this browser so a later scan can be compared with it.
import type { Confidence, RuleCategory, Severity } from './audit';

/** One failing finding as kept in a baseline. No selectors, element ids or evidence: only what is needed to tell it apart later. */
export interface StoredIssue {
  dedupeKey: string;
  ruleId: string;
  severity: Severity;
  confidence: Confidence;
  title: string;
  occurrences: number;
}

export interface StoredCluster {
  clusterId: string;
  componentType: 'button' | 'input' | 'select' | 'card' | 'badge';
  consistencyScore: number;
  totalInstances: number;
}

export interface Baseline {
  id: string;
  name: string;
  /** The page (query and fragment removed). `*` matches any run of characters. */
  urlPattern: string;
  viewportLabel: 'mobile' | 'tablet' | 'desktop' | 'custom';
  /** Of the report this was made from; a different version means scoring was recalibrated since. */
  schemaVersion: number;
  createdAt: number;
  score: number;
  categoryScores: Partial<Record<RuleCategory, number | null>>;
  issues: StoredIssue[];
  clusters: StoredCluster[];
}
