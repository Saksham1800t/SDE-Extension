import { RULE_CATEGORIES, type AuditReport, type RuleCategory } from '../../../types/audit';
import { AlertIcon, band, Badge, CheckCircleIcon, ChevronIcon, DeviceIcon, SectionTitle, XCircleIcon } from './ui';

/** Categories whose checks are not built in this version (PLAN §14: v0.2 and later), as opposed to ones with nothing to check on this page. */
const NOT_BUILT: ReadonlySet<RuleCategory> = new Set(['ai-slop-heuristic']);

/** Categories that only run once the person has imported design tokens to compare the page with. */
const NEEDS_TOKENS: ReadonlySet<RuleCategory> = new Set(['color-token']);

const NA_BADGE = (c: RuleCategory): string => (NOT_BUILT.has(c) ? 'not available yet' : NEEDS_TOKENS.has(c) ? 'needs tokens' : 'not applicable here');
const NA_TEXT = (c: RuleCategory): string =>
  NOT_BUILT.has(c)
    ? 'No checks for this category in this version. Its weight is shared by the others.'
    : NEEDS_TOKENS.has(c)
      ? 'Import or adopt design tokens in Settings to check colors against them. Until then its weight is shared by the others.'
      : 'Nothing on this page could be checked in this category. Its weight is shared by the others.';

const RING_R = 35;
const RING_LEN = 2 * Math.PI * RING_R;

function summary(report: AuditReport): string {
  const critical = report.criticalIssues.length;
  const total = critical + report.issues.length;
  if (total === 0) return 'All active accessibility, layout and component checks passed.';
  const parts = [`${total} issue${total === 1 ? '' : 's'} to fix`];
  if (critical > 0) parts.push(`${critical} critical`);
  if (report.needsReview.length > 0) parts.push(`${report.needsReview.length} to review`);
  return `${parts.join(' · ')}.`;
}

/** The single headline score, its category bars, and the full derivation (PLAN §12.2). */
export function ScoreHeader({ report, partial, viewportOnly = false, a11yStatus }: { report: AuditReport; partial: boolean; viewportOnly?: boolean; a11yStatus: 'idle' | 'running' | 'done' | 'unavailable' }) {
  const provisional = a11yStatus === 'running';
  const b = band(report.score);
  const Icon = b.tone === 'ok' ? CheckCircleIcon : b.tone === 'warn' ? AlertIcon : XCircleIcon;
  return (
    <section aria-label="Score" data-testid="score" data-score={report.score} className="space-y-4">
      <div className="score-card relative flex items-center justify-between gap-3 overflow-hidden rounded-lg border border-accent-line bg-gradient-to-br from-surface to-[var(--accent-tint)] p-4 shadow-[0_10px_26px_-10px_var(--accent-glow)] transition-shadow hover:shadow-[0_16px_34px_-10px_var(--accent-glow)]">
        <div className="relative flex h-[84px] w-[84px] shrink-0 items-center justify-center">
          <svg className="h-[84px] w-[84px] -rotate-90" viewBox="0 0 84 84" aria-hidden="true">
            <circle cx="42" cy="42" r={RING_R} fill="none" stroke="var(--line)" strokeWidth="7" />
            <circle
              cx="42" cy="42" r={RING_R} fill="none" strokeWidth="7" strokeLinecap="round"
              stroke={b.tone === 'ok' ? 'var(--ok-bar)' : b.tone === 'warn' ? 'var(--warn-bar)' : 'var(--err-bar)'}
              strokeDasharray={RING_LEN} strokeDashoffset={RING_LEN * (1 - report.score / 100)}
              style={{ transition: 'stroke-dashoffset 0.55s cubic-bezier(0.22, 1, 0.36, 1)' }}
            />
          </svg>
          <div className="absolute flex flex-col items-center leading-none">
            <span className="text-2xl font-extrabold tabular-nums tracking-tight" data-testid="score-value">{report.score}</span>
            <span className="mt-0.5 text-2xs text-fg-3">/ 100</span>
          </div>
        </div>

        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={b.tone} className="!px-2 !py-[3px] !text-sm"><Icon size={13} />{b.label}</Badge>
            <span className="inline-flex items-center gap-1 rounded-lg border border-line bg-panel px-2 py-0.5 font-mono text-xs text-fg-2">
              <DeviceIcon size={12} />{report.viewport.width}px · {report.viewport.label}
            </span>
            {(partial || provisional || viewportOnly) && (
              <Badge tone="accent" className="!font-medium" ><span data-testid="provisional">{viewportOnly ? 'preliminary: viewport only' : provisional ? 'provisional: accessibility pending' : 'partial: still scanning'}</span></Badge>
            )}
          </div>
          <p className="text-sm text-fg-2">{summary(report)}</p>
        </div>

        <div className="iso-widget hidden shrink-0 cursor-default flex-col items-center justify-center min-[520px]:flex" style={{ perspective: 450, width: 68, height: 76 }} aria-hidden="true">
          <div className="iso-stack"><div className="iso-layer" /><div className="iso-layer" /><div className="iso-layer" /></div>
          <span className="mt-2.5 font-mono text-[9px] font-bold uppercase tracking-wide text-fg-3">DOM layers</span>
        </div>
      </div>

      <div className="space-y-2">
        <SectionTitle>Category breakdown</SectionTitle>
        <ul className="overflow-hidden rounded-lg border border-line bg-panel" data-testid="category-bars">
          {RULE_CATEGORIES.map((c) => {
            const s = report.categoryScores[c];
            const score = s.score;
            const na = score === null;
            const cb = score === null ? null : band(score);
            return (
              <li
                key={c}
                data-category={c}
                data-category-score={s.score ?? 'n/a'}
                className={`grid grid-cols-[minmax(135px,1.3fr)_1fr_44px] items-center gap-3 border-b border-line px-3 py-2.5 last:border-b-0 ${na ? 'bg-muted text-fg-3' : 'hover:bg-surface'}`}
              >
                <span className="flex min-w-0 flex-wrap items-center gap-1.5">
                  <span className={`font-mono text-sm font-medium ${na ? 'text-fg-3' : 'text-fg'}`}>{c}</span>
                  {na && (
                    <span className="group relative inline-flex cursor-help items-center rounded border border-line bg-panel px-1.5 text-2xs font-medium text-fg-3" tabIndex={0} aria-label={`${NA_BADGE(c)}. ${NA_TEXT(c)}`}>
                      {NA_BADGE(c)}
                      <span role="tooltip" className="pointer-events-none invisible absolute bottom-[calc(100%+6px)] left-0 z-30 w-56 translate-y-1 rounded-lg border border-line-strong bg-ink px-2.5 py-2 text-xs font-normal text-ink-fg opacity-0 transition group-hover:visible group-hover:translate-y-0 group-hover:opacity-100 group-focus-visible:visible group-focus-visible:translate-y-0 group-focus-visible:opacity-100">
                        {NA_TEXT(c)}
                      </span>
                    </span>
                  )}
                </span>
                <span className="h-2 overflow-hidden rounded-full border border-line bg-surface" aria-hidden="true">
                  {cb && <span className={`block h-full rounded-full transition-[width] duration-500 ${cb.bar}`} style={{ width: `${s.score}%` }} />}
                  {na && <span className="mt-[2px] block h-0 w-full border-t border-dashed border-line-strong" />}
                </span>
                <span className={`text-right font-mono text-sm tabular-nums ${na ? 'font-medium text-fg-3' : `font-bold ${cb?.text ?? ''}`}`}>{score === null ? 'n/a' : Math.round(score)}</span>
              </li>
            );
          })}
        </ul>
      </div>

      <details className="rounded-lg border border-line bg-surface">
        <summary className="flex min-h-9 cursor-pointer items-center justify-between px-3 py-2 text-sm font-semibold">
          <span>How this score was calculated</span>
          <ChevronIcon className="text-fg-3" />
        </summary>
        <ol className="list-decimal space-y-1 border-t border-line px-3 py-2.5 pl-8 font-mono text-xs text-fg-2" data-testid="score-explanation">
          {report.scoreExplanation.map((line, i) => <li key={i}>{line}</li>)}
        </ol>
      </details>
    </section>
  );
}
