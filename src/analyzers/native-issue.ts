// Builds the AuditIssue shape shared by the native (non-axe) analyzers that live outside layout.ts.
import type { AuditIssue, Confidence, RuleCategory, Severity } from '../types/audit';
import type { RuleConfig } from '../types/config';
import type { ElementSnapshot } from '../types/snapshot';

export interface NativeIssueInput {
  ruleId: string;
  category: RuleCategory;
  /** Part of the stable dedupe key: what was grouped (a property name, a value, a family list). */
  group: string;
  severity: Severity;
  confidence: Confidence;
  title: string;
  explanation: string;
  evidence: Record<string, string>;
  elements: readonly ElementSnapshot[];
  currentValue: string;
  expectedValue?: string;
  fix: string;
}

export function makeNativeIssue(i: NativeIssueInput, cfg: RuleConfig): AuditIssue {
  const shown = i.elements.slice(0, cfg.issueElementCap);
  return {
    dedupeKey: `${i.ruleId}::${i.group}::${i.currentValue}`,
    ruleId: i.ruleId,
    source: 'native',
    category: i.category,
    severity: i.severity,
    confidence: i.confidence,
    outcome: 'fail',
    title: i.title,
    explanation: i.explanation,
    evidence: i.evidence,
    occurrenceCount: i.elements.length,
    elementIds: shown.map((e) => e.id),
    selectors: shown.map((e) => e.selector),
    currentValue: i.currentValue,
    ...(i.expectedValue ? { expectedValue: i.expectedValue } : {}),
    fix: i.fix,
  };
}
