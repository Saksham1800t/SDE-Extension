// axe-core results -> AuditIssue (PLAN §8.3). Pure.
//   violations -> outcome 'fail', confidence 'definite'
//   incomplete -> outcome 'needs-review', never scored
import type { AuditIssue, Severity } from '../types/audit';
import type { AxeImpact, AxeNodeSlice, AxeRuleSlice, AxeStage } from '../types/a11y';
import type { RuleConfig } from '../types/config';
import type { ElementSnapshot } from '../types/snapshot';
import { isCriticalContrast, isLargeText } from './contrast';
import { parsePx, round } from './parse';

/** Rules that mean "a control has no accessible name"; critical when the control is primary. */
const NAME_RULES = new Set(['button-name', 'link-name', 'input-button-name', 'select-name', 'label', 'aria-command-name', 'aria-input-field-name', 'aria-toggle-field-name']);

const FIXES: Record<string, string> = {
  'color-contrast': 'Raise the contrast to at least 4.5:1 (3:1 for large text) by darkening the text color or lightening the background.',
  'button-name': 'Give the button visible text, an aria-label, or aria-labelledby; icon-only buttons need an aria-label.',
  'link-name': 'Give the link descriptive text or an aria-label; an image-only link needs alt text on the image.',
  'input-button-name': 'Set a value (or aria-label) on the input button so it has a name.',
  'select-name': 'Associate a <label for> or add an aria-label to the select.',
  label: 'Associate a visible <label for="id"> with the field, or add an aria-label if no visible label fits the design.',
  'image-alt': 'Add an alt attribute: describe the image, or use alt="" if it is purely decorative.',
  'html-has-lang': 'Add a lang attribute to the <html> element, for example <html lang="en">.',
  'document-title': 'Add a descriptive <title> to the document.',
  'page-has-heading-one': 'Add one <h1> that names the page.',
  'landmark-one-main': 'Wrap the primary content in a <main> element.',
  region: 'Put page content inside landmarks (<header>, <nav>, <main>, <footer>).',
  'heading-order': 'Do not skip heading levels; use h2 under h1, h3 under h2, and so on.',
  'target-size': 'Make the target at least 24x24 CSS px, or add spacing around it so a 24px circle fits.',
  'scrollable-region-focusable': 'Make the scrollable area keyboard reachable with tabindex="0" (and a role or label if needed).',
  'duplicate-id': 'Give every element a unique id.',
  'aria-allowed-attr': 'Remove ARIA attributes that this role does not support.',
  'aria-required-attr': 'Add the ARIA attributes this role requires.',
  'aria-valid-attr-value': 'Fix the ARIA attribute value; ids it references must exist.',
};

const REASONS: Record<string, string> = {
  bgImage: 'the background is an image',
  bgGradient: 'the background is a gradient',
  bgOverlap: 'another element overlaps the text',
  imgNode: 'the text sits on an <img>',
  fgAlpha: 'the text color is semi-transparent',
  elmPartiallyObscured: 'the element is partially covered',
  elmPartiallyObscuring: 'the element covers another',
  shortTextContent: 'the text is too short to judge',
  pseudoContent: 'the text comes from a pseudo-element',
  colorParse: 'a color could not be parsed',
  equalRatio: 'text and background are identical',
  default: 'axe-core could not decide automatically',
};

function wcagRefs(tags: readonly string[]): string[] {
  return tags
    .map((t) => /^wcag(\d)(\d)(\d{1,2})$/.exec(t))
    .filter((m): m is RegExpExecArray => m !== null)
    .map((m) => `${m[1]}.${m[2]}.${m[3]}`);
}

function severityOf(impact: AxeImpact): Severity {
  return impact === 'critical' || impact === 'serious' ? 'warning' : 'info';
}

interface Merged {
  ruleId: string;
  kind: AxeRuleSlice['kind'];
  meta: AxeRuleSlice;
  nodes: AxeNodeSlice[];
}

function mergeRules(stage: AxeStage): Merged[] {
  const map = new Map<string, Merged>();
  for (const frame of stage.frames) {
    for (const r of frame.rules) {
      const key = `${r.kind}|${r.ruleId}`;
      const m = map.get(key);
      if (m) m.nodes.push(...r.nodes);
      else map.set(key, { ruleId: r.ruleId, kind: r.kind, meta: r, nodes: [...r.nodes] });
    }
  }
  return [...map.values()].sort((a, b) => a.ruleId.localeCompare(b.ruleId));
}

/** A control is "primary" when it lives in the main landmark or a form. */
function isPrimary(el: ElementSnapshot, byId: ReadonlyMap<string, ElementSnapshot>): boolean {
  const seen = new Set<string>();
  for (let n: ElementSnapshot | undefined = el; n && !seen.has(n.id); n = n.parentId ? byId.get(n.parentId) : undefined) {
    seen.add(n.id);
    if (n.tagName === 'main' || n.tagName === 'form' || n.role === 'main' || n.role === 'form') return true;
  }
  return false;
}

interface Resolved {
  node: AxeNodeSlice;
  el: ElementSnapshot;
}

function nodeIsCritical(ruleId: string, r: Resolved, byId: ReadonlyMap<string, ElementSnapshot>, cfg: RuleConfig): boolean {
  if (ruleId === 'color-contrast' && r.node.contrast) {
    const px = parsePx(r.el.styles.fontSize) ?? 16;
    const large = r.node.contrast.expected <= cfg.contrastAALarge || isLargeText(px, Number.parseInt(r.el.styles.fontWeight, 10) || 400, cfg);
    return isCriticalContrast(r.node.contrast.ratio, large, cfg);
  }
  if (NAME_RULES.has(ruleId)) return r.el.visible && isPrimary(r.el, byId);
  return false;
}

export interface NormalizedA11y {
  issues: AuditIssue[];
  /** Distinct axe rules that ran and either passed or failed: the applicable-check count for scoring. */
  applicableChecks: number;
  /** Snapshot elements axe could inspect (own document, not under a closed shadow root). */
  axeElements: number;
}

export function normalizeAxe(stage: AxeStage, elements: readonly ElementSnapshot[], unreachable: ReadonlySet<string>, cfg: RuleConfig): NormalizedA11y {
  const byId = new Map(elements.map((e) => [e.id, e] as const));
  const merged = mergeRules(stage);
  const issues: AuditIssue[] = [];
  const decided = new Set<string>();

  for (const m of merged) {
    if (m.kind === 'pass' || m.kind === 'violation') decided.add(m.ruleId);
    if (m.kind === 'pass') continue;

    // Nodes we cannot find in the snapshot (excluded, removed since the scan) are dropped, never guessed.
    const resolved: Resolved[] = [];
    for (const node of m.nodes) {
      const el = byId.get(node.elementId);
      if (el) resolved.push({ node, el });
    }
    if (resolved.length === 0) continue;

    const { help, description, helpUrl, tags, impact } = m.meta;
    const wcag = wcagRefs(tags).join(', ');
    const common = { ruleId: `axe/${m.ruleId}`, source: 'axe' as const, category: 'accessibility' as const, helpUrl };

    if (m.kind === 'incomplete') {
      const reasons = [...new Set(resolved.map((r) => REASONS[r.node.reason ?? 'default'] ?? REASONS.default!))];
      issues.push({
        ...common,
        dedupeKey: `axe/${m.ruleId}::review::all`,
        severity: 'info',
        confidence: 'heuristic',
        outcome: 'needs-review',
        title: `Needs review: ${help}`,
        explanation: `axe-core could not decide this automatically (${reasons.join('; ')}). ${description}`,
        evidence: { rule: m.ruleId, ...(wcag ? { wcag } : {}), reasons: reasons.join('; ') },
        occurrenceCount: resolved.length,
        elementIds: resolved.slice(0, cfg.issueElementCap).map((r) => r.el.id),
        selectors: resolved.slice(0, cfg.issueElementCap).map((r) => r.el.selector),
        currentValue: 'undetermined',
        fix: `Check this manually. ${FIXES[m.ruleId] ?? help}`,
      });
      continue;
    }

    for (const critical of [true, false]) {
      const group = resolved.filter((r) => nodeIsCritical(m.ruleId, r, byId, cfg) === critical);
      if (group.length === 0) continue;
      const evidence: Record<string, string> = { rule: m.ruleId, ...(impact ? { impact } : {}), ...(wcag ? { wcag } : {}) };
      let current = `${group.length} element${group.length === 1 ? '' : 's'}`;
      let expected: string | undefined;
      const withContrast = group.filter((g) => g.node.contrast);
      if (m.ruleId === 'color-contrast' && withContrast.length > 0) {
        const worst = withContrast.reduce((a, b) => (b.node.contrast!.ratio < a.node.contrast!.ratio ? b : a)).node.contrast!;
        Object.assign(evidence, { ratio: `${round(worst.ratio, 2)}:1`, required: `${worst.expected}:1`, fg: worst.fg, bg: worst.bg, fontSize: worst.fontSize });
        current = `${round(worst.ratio, 2)}:1`;
        expected = `>= ${worst.expected}:1`;
      }
      issues.push({
        ...common,
        dedupeKey: `axe/${m.ruleId}::${critical ? 'critical' : 'standard'}::all`,
        severity: critical ? 'critical' : severityOf(impact),
        ...(critical ? { criticalDomain: 'accessibility' as const } : {}),
        confidence: 'definite',
        outcome: 'fail',
        title: help,
        explanation: `${description} ${group.length === 1 ? 'One element fails' : `${group.length} elements fail`} this rule${wcag ? ` (WCAG ${wcag})` : ''}.${critical ? ' It is critical because ' + (m.ruleId === 'color-contrast' ? 'the contrast is below 3:1 (2:1 for large text).' : 'a primary control has no accessible name.') : ''}`,
        evidence,
        occurrenceCount: group.length,
        elementIds: group.slice(0, cfg.issueElementCap).map((g) => g.el.id),
        selectors: group.slice(0, cfg.issueElementCap).map((g) => g.el.selector),
        currentValue: current,
        ...(expected ? { expectedValue: expected } : {}),
        fix: FIXES[m.ruleId] ?? `${help}. See ${helpUrl}.`,
      });
    }
  }

  let axeElements = 0;
  if (stage.status === 'done' || stage.status === 'running') {
    for (const e of elements) if (e.documentId === null && !unreachable.has(e.id)) axeElements++;
  }
  return { issues, applicableChecks: decided.size, axeElements };
}
