import { useState, useSyncExternalStore } from 'react';
import { RULE_CATEGORIES, type AuditIssue, type RuleCategory, type Severity } from '../../../types/audit';
import { itemsForIssue, overlayStore } from '../stores/overlay-store';
import { AlertIcon, Badge, btnPressed, btnSecondary, CheckCircleIcon, ClipboardIcon, EyeIcon, InfoIcon, StateCard, XCircleIcon, type Tone } from './ui';

const SEVERITY_ORDER: Record<Severity, number> = { critical: 0, warning: 1, info: 2 };
const SEVERITY_TONE: Record<Severity, Tone> = { critical: 'err', warning: 'warn', info: 'neutral' };
const SEVERITY_ICON = { critical: XCircleIcon, warning: AlertIcon, info: InfoIcon } as const;

function byImportance(a: AuditIssue, b: AuditIssue): number {
  return SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || b.occurrenceCount - a.occurrenceCount || a.dedupeKey.localeCompare(b.dedupeKey);
}

function IssueItem({ issue, onCopyPrompt }: { issue: AuditIssue; onCopyPrompt?: (issues: AuditIssue[]) => void }) {
  const { activeKey } = useSyncExternalStore(overlayStore.subscribe, overlayStore.getState);
  const active = activeKey === issue.dedupeKey;
  const canHighlight = issue.elementIds.length > 0;
  const SevIcon = SEVERITY_ICON[issue.severity];
  return (
    <li className="flex flex-col gap-2 rounded-lg border border-line bg-surface p-3 transition hover:-translate-y-0.5 hover:border-accent-line hover:shadow-[0_8px_20px_-8px_var(--accent-glow)]" data-testid="issue" data-rule-id={issue.ruleId} data-severity={issue.severity} data-outcome={issue.outcome} data-confidence={issue.confidence} data-source={issue.source} data-title={issue.title} data-occurrences={issue.occurrenceCount} data-selectors={issue.selectors.slice(0, 5).join(' | ')}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="font-mono text-sm font-bold">{issue.title}</h4>
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge tone={SEVERITY_TONE[issue.severity]}>
            <SevIcon size={11} />
            {issue.criticalDomain ? `critical · ${issue.criticalDomain}` : issue.severity}
          </Badge>
          <Badge tone="accent" className="!font-medium">{issue.confidence}</Badge>
          {issue.source === 'axe' && <Badge className="!font-medium">axe-core</Badge>}
          {issue.occurrenceCount > 1 && <span className="text-xs text-fg-3">× {issue.occurrenceCount}</span>}
        </div>
      </div>
      <p className="text-sm">{issue.explanation}</p>
      <dl className="flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-fg-2" data-testid="evidence">
        {Object.entries(issue.evidence).filter(([k]) => k !== 'rule').slice(0, 8).map(([k, v]) => (
          <div key={k} className="flex gap-1"><dt className="text-fg-3">{k}</dt><dd className="font-mono">{v}</dd></div>
        ))}
      </dl>
      <p className="text-sm"><span className="font-semibold">Fix:</span> {issue.fix}</p>
      {issue.selectors.length > 0 && (
        <p className="break-all rounded-md border border-line bg-panel px-2 py-1 font-mono text-xs text-fg-2">
          {issue.selectors.slice(0, 3).join('  ·  ')}
          {issue.occurrenceCount > 3 && `  · +${issue.occurrenceCount - 3} more`}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2 pt-0.5">
        <button
          type="button"
          aria-pressed={active}
          disabled={!canHighlight}
          title={canHighlight ? 'Outline the affected elements on the page' : 'This finding is about the whole page'}
          onClick={() => overlayStore.toggle(issue.dedupeKey, itemsForIssue(issue))}
          className={active ? btnPressed : btnSecondary}
        >
          <EyeIcon size={13} />
          {active ? 'Hide on page' : 'Show on page'}
        </button>
        {onCopyPrompt && (
          <button type="button" onClick={() => onCopyPrompt([issue])} title="Build a prompt for your AI tool. You review it before anything is copied." className={btnSecondary}>
            <ClipboardIcon size={13} />
            Copy prompt…
          </button>
        )}
        {issue.helpUrl && (
          <a className="ml-auto text-xs text-accent underline" href={issue.helpUrl} target="_blank" rel="noreferrer noopener">Learn more</a>
        )}
      </div>
    </li>
  );
}

interface Props {
  issues: AuditIssue[];
  /** 'review' lists findings that could not be decided automatically; they are never scored. */
  mode: 'issues' | 'review';
  /** Shown instead of "nothing found" while some checks are still running. */
  pendingNote?: string;
  /** Opens the review screen for a prompt about these issues. Nothing is copied by calling it. */
  onCopyPrompt?: (issues: AuditIssue[]) => void;
}

const selectCls = 'h-8 min-w-[140px] flex-1 cursor-pointer rounded-lg border border-line-strong bg-surface px-2.5 text-sm font-medium text-fg hover:border-accent-line';

export function IssueList({ issues, mode, pendingNote, onCopyPrompt }: Props) {
  const [severity, setSeverity] = useState<Severity | 'all'>('all');
  const [category, setCategory] = useState<RuleCategory | 'all'>('all');
  const isReview = mode === 'review';
  const sorted = [...issues].sort(byImportance);
  const shown = sorted.filter((i) => (severity === 'all' || i.severity === severity) && (category === 'all' || i.category === category));
  const categories = RULE_CATEGORIES.filter((c) => issues.some((i) => i.category === c));
  const filtering = severity !== 'all' || category !== 'all';
  return (
    <section data-testid={isReview ? 'needs-review' : 'issues'} aria-label={isReview ? 'Needs review' : 'Issues'} className="flex flex-col gap-3">
      {isReview && <p className="text-sm text-fg-2">Checks that could not be decided automatically. They are listed for a human to look at and never change the score.</p>}
      {!isReview && sorted.length > 1 && (
        <div className="flex flex-wrap gap-2">
          <select value={severity} onChange={(e) => setSeverity(e.target.value as Severity | 'all')} aria-label="Filter by severity" className={selectCls}>
            <option value="all">Severity: all</option>
            <option value="critical">Critical</option>
            <option value="warning">Warning</option>
            <option value="info">Info</option>
          </select>
          <select value={category} onChange={(e) => setCategory(e.target.value as RuleCategory | 'all')} aria-label="Filter by category" className={selectCls}>
            <option value="all">Category: all</option>
            {categories.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>
      )}
      {!isReview && onCopyPrompt && shown.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => onCopyPrompt(shown)} className={btnSecondary} data-testid="copy-all">
            <ClipboardIcon size={13} />
            Copy prompt for all {shown.length} issue{shown.length === 1 ? '' : 's'}…
          </button>
          <span className="text-xs text-fg-3">You will review the text before anything is copied.</span>
        </div>
      )}
      {shown.length === 0 ? (
        filtering ? (
          <p className="text-sm text-fg-2">No issues match these filters.</p>
        ) : isReview ? (
          <StateCard icon={<CheckCircleIcon size={20} />} tone="ok" title="Nothing queued for manual review">
            <p className="max-w-[340px] text-sm text-fg-2" data-testid="no-review">Nothing needs review. {pendingNote}</p>
          </StateCard>
        ) : (
          <StateCard icon={<CheckCircleIcon size={20} />} tone="ok" title="Zero issues found">
            <p className="max-w-[340px] text-sm text-fg-2" data-testid="no-issues">No issues found. {pendingNote}</p>
          </StateCard>
        )
      ) : (
        <ul className="flex flex-col gap-2.5">{shown.map((i) => <IssueItem key={i.dedupeKey} issue={i} {...(!isReview && onCopyPrompt ? { onCopyPrompt } : {})} />)}</ul>
      )}
    </section>
  );
}
