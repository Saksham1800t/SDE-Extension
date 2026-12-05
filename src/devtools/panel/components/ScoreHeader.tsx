import { RULE_CATEGORIES, type AuditReport } from '../../../types/audit';

function band(score: number): { label: string; text: string; bar: string } {
  if (score >= 85) return { label: 'Healthy', text: 'text-green-700', bar: 'bg-green-600' };
  if (score >= 60) return { label: 'Needs work', text: 'text-amber-800', bar: 'bg-amber-600' };
  return { label: 'Broken', text: 'text-red-700', bar: 'bg-red-600' };
}

/** The single headline score, its category bars, and the full derivation (PLAN §12.2). */
export function ScoreHeader({ report, partial, viewportOnly = false, a11yStatus }: { report: AuditReport; partial: boolean; viewportOnly?: boolean; a11yStatus: 'idle' | 'running' | 'done' | 'unavailable' }) {
  const provisional = a11yStatus === 'running';
  const b = band(report.score);
  return (
    <section aria-label="Score" data-testid="score" data-score={report.score} className="rounded border border-neutral-200 p-3">
      <div className="flex items-baseline gap-3">
        <span className={`text-4xl font-semibold tabular-nums ${b.text}`} data-testid="score-value">{report.score}</span>
        <span className="text-sm text-neutral-600">/ 100 · {b.label}</span>
        {(partial || provisional || viewportOnly) && <span className="rounded bg-neutral-100 px-1.5 py-0.5 text-xs text-neutral-700" data-testid="provisional">{viewportOnly ? 'preliminary: viewport only' : provisional ? 'provisional: accessibility pending' : 'partial: still scanning'}</span>}
        <span className="ml-auto text-xs text-neutral-600">{report.viewport.width}px · {report.viewport.label}</span>
      </div>

      <ul className="mt-3 space-y-1.5" data-testid="category-bars">
        {RULE_CATEGORIES.map((c) => {
          const s = report.categoryScores[c];
          return (
            <li key={c} className="grid grid-cols-[11rem_1fr_3rem] items-center gap-2 text-xs" data-category={c} data-category-score={s.score ?? 'n/a'}>
              <span className={s.score === null ? 'text-neutral-500' : ''}>{c}</span>
              <span className="h-1.5 overflow-hidden rounded bg-neutral-100" aria-hidden>
                {s.score !== null && <span className={`block h-full ${band(s.score).bar}`} style={{ width: `${s.score}%` }} />}
              </span>
              <span className="text-right tabular-nums">{s.score === null ? 'n/a' : Math.round(s.score)}</span>
            </li>
          );
        })}
      </ul>

      <details className="mt-3">
        <summary className="cursor-pointer text-xs text-neutral-700">How this score was calculated</summary>
        <ol className="mt-2 list-decimal space-y-0.5 pl-5 text-xs text-neutral-700" data-testid="score-explanation">
          {report.scoreExplanation.map((line, i) => <li key={i}>{line}</li>)}
        </ol>
      </details>
    </section>
  );
}
