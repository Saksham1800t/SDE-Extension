// What differs between the same page scanned at several screen sizes (PLAN §8.7). Pure: reports in, a comparison out.
import type { AuditReport, Severity } from '../types/audit';

export interface SizeReport {
  id: string;
  label: string;
  report: AuditReport;
}

export interface SizeSummary {
  id: string;
  label: string;
  score: number;
  critical: number;
  issues: number;
  needsReview: number;
}

export interface FindingAcrossSizes {
  dedupeKey: string;
  ruleId: string;
  title: string;
  severity: Severity;
  presentAt: string[];
  absentAt: string[];
}

export interface ViewportComparison {
  sizes: SizeSummary[];
  /** Findings that appear at every size scanned. */
  everywhere: number;
  /** Findings that appear at some sizes and not at others, worst first. */
  differing: FindingAcrossSizes[];
}

const RANK: Record<Severity, number> = { critical: 0, warning: 1, info: 2 };

export function compareSizes(reports: readonly SizeReport[]): ViewportComparison {
  const sizes = reports.map(({ id, label, report }): SizeSummary => ({ id, label, score: report.score, critical: report.criticalIssues.length, issues: report.issues.length, needsReview: report.needsReview.length }));
  const seen = new Map<string, { ruleId: string; title: string; severity: Severity; at: Set<string> }>();
  for (const { id, report } of reports) {
    for (const i of [...report.criticalIssues, ...report.issues]) {
      const e = seen.get(i.dedupeKey);
      if (!e) seen.set(i.dedupeKey, { ruleId: i.ruleId, title: i.title, severity: i.severity, at: new Set([id]) });
      else {
        e.at.add(id);
        if (RANK[i.severity] < RANK[e.severity]) e.severity = i.severity;
      }
    }
  }
  const ids = reports.map((r) => r.id);
  let everywhere = 0;
  const differing: FindingAcrossSizes[] = [];
  for (const [dedupeKey, e] of seen) {
    if (e.at.size === ids.length) everywhere++;
    else differing.push({ dedupeKey, ruleId: e.ruleId, title: e.title, severity: e.severity, presentAt: ids.filter((id) => e.at.has(id)), absentAt: ids.filter((id) => !e.at.has(id)) });
  }
  differing.sort((a, b) => RANK[a.severity] - RANK[b.severity] || a.dedupeKey.localeCompare(b.dedupeKey));
  return { sizes, everywhere, differing };
}
