// Turns audit findings into a prompt for the developer's own AI tool (PLAN §11.2). Pure.
// The result is only a DRAFT: nothing here can send or copy it. It must pass PayloadReviewModal first.
//
// Default payload: rule id, evidence, the computed-style subset, expected value, selector, source hint
// (dev origins only), and for component issues the group's recommended spec. No page text, no URL.
import { findSecrets, redactText } from '../../../content/redactor';
import type { PromptElement } from '../../../types/analysis';
import type { AuditIssue, AuditReport, ComponentCluster, Severity } from '../../../types/audit';
import type { RuleConfig } from '../../../types/config';
import { DEFAULT_RULE_CONFIG } from '../../../types/config';

export interface DraftPayload {
  text: string;
  /** Items in the prompt: single issues plus batched component groups. */
  itemCount: number;
  estimatedTokens: number;
  /** Secrets the redactor masked while building this draft (kind and count), shown in the review modal. */
  redactions: Array<{ kind: string; count: number }>;
}

export interface PromptInput {
  report: Pick<AuditReport, 'viewport' | 'clusters'>;
  elements: Readonly<Record<string, PromptElement>>;
}

const SEVERITY_ORDER: Record<Severity, number> = { critical: 0, warning: 1, info: 2 };
/** Rules that cannot be fixed without finding a specific control, so its (redacted, capped) name helps. */
const NAME_RULES = /(button-name|link-name|input-button-name|select-name|label|image-alt|aria-input-field-name)$/;
const EVIDENCE_FULL = 6;
const EVIDENCE_SHORT = 3;
const FIX_LAST_RESORT_CHARS = 200;

export const PROMPT_HEADER = (viewport: PromptInput['report']['viewport']): string =>
  [
    `You are fixing UI problems found by an automated audit (SDE-Deslop) of a rendered web page. Viewport: ${viewport.width}px wide (${viewport.label}).`,
    'For each item below, make the smallest change that fixes it and change nothing else. Selectors are best-effort: if one does not match, find the element by its tag, role and styles. Do not add dependencies.',
  ].join('\n');

/** A rough token count (about 4 characters per token); good enough for budgeting. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

const code = (s: string) => `\`${s}\``;

function evidenceText(ev: Record<string, string>, max: number): string {
  return Object.entries(ev)
    .filter(([k]) => k !== 'rule')
    .slice(0, max)
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

function elementText(selector: string, el: PromptElement | undefined, withStyles: boolean, withName: boolean): string {
  if (!el) return code(selector);
  const parts = [`${code(selector)} <${el.tagName}> ${el.size.width}x${el.size.height}`];
  if (el.sourceHint) parts.push(`[${el.sourceHint}]`);
  if (withName && el.accessibleName) parts.push(`name "${el.accessibleName}"`);
  const line = parts.join(' ');
  if (!withStyles) return line;
  const styles = Object.entries(el.styles).map(([k, v]) => `${k}=${v}`).join('; ');
  return `${line}\n    styles: ${styles}`;
}

/** The same issue at four levels of detail; the first that fits the budget wins. */
function issueBlock(n: number, issue: AuditIssue, input: PromptInput, cfg: RuleConfig): string {
  const label = issue.criticalDomain ? `critical, ${issue.criticalDomain}` : issue.severity;
  const withName = NAME_RULES.test(issue.ruleId);
  const total = issue.occurrenceCount;

  const build = (level: 0 | 1 | 2 | 3): string => {
    const lines = [`### ${n}. ${issue.title}`, `- Rule: ${issue.ruleId} (${label}, ${issue.confidence})`];
    if (level <= 2) {
      lines.push(`- Found: ${issue.currentValue || 'n/a'}${issue.expectedValue ? `   Expected: ${issue.expectedValue}` : ''}`);
      const ev = evidenceText(issue.evidence, level === 2 ? EVIDENCE_SHORT : EVIDENCE_FULL);
      if (ev) lines.push(`- Evidence: ${ev}`);
      const shown = level === 2 ? 1 : cfg.promptElementsPerIssue;
      const picks = issue.selectors.slice(0, shown).map((sel, i) => elementText(sel, input.elements[issue.elementIds[i] ?? ''], level === 0, withName));
      if (picks.length > 0) {
        lines.push(`- Affected (${total}):`);
        for (const p of picks) lines.push(`  - ${p}`);
        if (total > picks.length) lines.push(`  - ... and ${total - picks.length} more like it`);
      }
    }
    lines.push(`- Fix: ${level === 3 ? issue.fix.slice(0, FIX_LAST_RESORT_CHARS) : issue.fix}`);
    return lines.join('\n');
  };

  for (const level of [0, 1, 2] as const) {
    const block = build(level);
    if (estimateTokens(block) <= cfg.promptTokensPerIssue) return block;
  }
  return build(3);
}

/** All the outliers of one group are one item: "apply this spec to these N elements" (PLAN §11.2). */
function clusterBlock(n: number, cluster: ComponentCluster, issues: readonly AuditIssue[], input: PromptInput, cfg: RuleConfig): string {
  const props = [...new Set(issues.flatMap((i) => (i.evidence.property ?? '').split(',')).filter(Boolean))];
  const outliers = cluster.outliers.filter((o) => props.some((p) => o.diffs[p]));
  const spec = props
    .map((p) => cluster.recommendedSpec[p])
    .map((s, i) => (s ? `${props[i]}: ${s.value} (${Math.round(s.share * 100)}% of the group)` : ''))
    .filter(Boolean)
    .join('; ');
  const shown = outliers.slice(0, cfg.promptClusterOutliers);
  const lines = [
    `### ${n}. ${outliers.length} outlying ${cluster.componentType}${outliers.length === 1 ? ' does not match its group' : 's do not match their group'}`,
    `- Group: ${cluster.totalInstances} ${cluster.componentType}s, ${cluster.sizeBucket} size, same background variant${cluster.clusterId.endsWith(':icon') ? ', icon-only' : ''}`,
    `- Spec to apply (the most common values): ${spec}`,
    `- Outliers (${outliers.length}):`,
  ];
  for (const o of shown) {
    const diffs = props.filter((p) => o.diffs[p]).map((p) => `${p} ${o.diffs[p]!.actual} -> ${o.diffs[p]!.expected}`).join('; ');
    const src = o.sourceHint ?? input.elements[o.elementId]?.sourceHint;
    lines.push(`  - ${code(o.selector)}${src ? ` [${src}]` : ''}: ${diffs}`);
  }
  if (outliers.length > shown.length) lines.push(`  - ... and ${outliers.length - shown.length} more`);
  lines.push('- Fix: set these properties on the outliers, ideally through one shared class or design token so they cannot drift apart again.');
  return lines.join('\n');
}

const byImportance = (a: AuditIssue, b: AuditIssue): number =>
  SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || b.occurrenceCount - a.occurrenceCount || a.dedupeKey.localeCompare(b.dedupeKey);

/**
 * Build a draft prompt for the given issues. Only failing issues are included: findings that need a
 * human's judgement (needs-review) are never turned into fix instructions.
 */
export function buildPrompt(input: PromptInput, issues: readonly AuditIssue[], cfg: RuleConfig = DEFAULT_RULE_CONFIG): DraftPayload {
  const failing = issues.filter((i) => i.outcome === 'fail');
  const singles = failing.filter((i) => !i.ruleId.startsWith('component/')).sort(byImportance);

  const byCluster = new Map<string, AuditIssue[]>();
  for (const i of failing.filter((x) => x.ruleId.startsWith('component/'))) {
    const clusterId = i.dedupeKey.split('::')[1] ?? '';
    byCluster.set(clusterId, [...(byCluster.get(clusterId) ?? []), i]);
  }

  const blocks: string[] = [];
  singles.forEach((i) => blocks.push(issueBlock(blocks.length + 1, i, input, cfg)));
  for (const [clusterId, group] of [...byCluster].sort((a, b) => a[0].localeCompare(b[0]))) {
    const cluster = input.report.clusters.find((c) => c.clusterId === clusterId);
    if (cluster) blocks.push(clusterBlock(blocks.length + 1, cluster, group, input, cfg));
  }

  const raw = [PROMPT_HEADER(input.report.viewport), '', `## Items (${blocks.length})`, '', blocks.join('\n\n')].join('\n').trimEnd();
  // Defence in depth: selectors and titles are already redacted, but mask anything that slipped through.
  const redactions = findSecrets(raw);
  const text = redactText(raw);
  return { text, itemCount: blocks.length, estimatedTokens: estimateTokens(text), redactions };
}
