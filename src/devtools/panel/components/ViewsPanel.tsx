import { useSyncExternalStore } from 'react';
import { compareSizes } from '../../../analyzers/viewport-compare';
import { VIEWPORT_PRESETS } from '../../../types/viewport';
import { schemeStore, viewportStore, type EmulationStore } from '../stores/emulation-store';
import { btnPrimary, InfoIcon, SectionTitle } from './ui';

const TONE: Record<string, string> = { critical: 'text-err', warning: 'text-warn', info: 'text-fg-2' };

interface SectionProps {
  store: EmulationStore;
  /** Prefix of the test ids: "viewport" gives viewports-run, viewport-row, and so on. */
  name: 'viewport' | 'scheme';
  title: string;
  intro: string;
  start: string;
  /** Called straight from the click, because the browser's permission prompt needs it. */
  onRun: () => void;
  busy: boolean;
  columnTitle: string;
  footnote: string;
}

function Section({ store, name, title, intro, start, onRun, busy, columnTitle, footnote }: SectionProps) {
  const run = useSyncExternalStore(store.subscribe, store.getState);
  const running = run.status === 'running';
  const comparison = run.results.length > 0 ? compareSizes(run.results.map((r) => ({ id: r.step.id, label: r.step.label, report: r.report }))) : null;
  const label = (id: string) => run.results.find((r) => r.step.id === id)?.step.label ?? VIEWPORT_PRESETS.find((p) => p.id === id)?.label ?? (id === 'dark' ? 'Dark' : id === 'light' ? 'Light' : id);

  return (
    <div className="space-y-3" data-testid={`${name}s-section`}>
      <div className="space-y-2">
        <SectionTitle>{title}</SectionTitle>
        <p className="flex items-start gap-1.5 text-sm text-fg-2">
          <InfoIcon size={14} className="mt-0.5 shrink-0" />
          <span>{intro}</span>
        </p>
        <button type="button" className={btnPrimary} disabled={running || busy} onClick={onRun} data-testid={`${name}s-run`}>
          {running ? `Scanning ${label(run.current ?? '')}…` : run.results.length > 0 ? 'Run again' : start}
        </button>
        {run.failure && (
          <p role="alert" className="rounded-lg border border-err-line bg-err-bg px-3 py-2 text-sm text-err" data-testid={`${name}s-failure`} data-kind={run.failure.kind}>
            {run.failure.message}
          </p>
        )}
      </div>

      {comparison && (
        <div className="space-y-3" data-testid={`${name}s-results`} data-status={run.status}>
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-fg-2">
                <th className="py-1 pr-2 font-medium">{columnTitle}</th>
                <th className="py-1 pr-2 font-medium">Score</th>
                <th className="py-1 pr-2 font-medium">Critical</th>
                <th className="py-1 pr-2 font-medium">Other</th>
                <th className="py-1 font-medium">To check</th>
              </tr>
            </thead>
            <tbody>
              {comparison.sizes.map((s) => (
                <tr key={s.id} className="border-t border-line" data-testid={`${name}-row`} data-size={s.id} data-score={s.score}>
                  <td className="py-1.5 pr-2">{s.label}</td>
                  <td className="py-1.5 pr-2 font-semibold tabular-nums">{s.score}</td>
                  <td className="py-1.5 pr-2 tabular-nums">{s.critical}</td>
                  <td className="py-1.5 pr-2 tabular-nums">{s.issues}</td>
                  <td className="py-1.5 tabular-nums">{s.needsReview}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className="space-y-1" data-testid={`${name}s-differing`}>
            <h4 className="text-xs font-semibold uppercase tracking-wide">{comparison.differing.length === 0 ? 'Same findings in every one' : `Only in some (${comparison.differing.length})`}</h4>
            <p className="text-xs text-fg-2">
              {comparison.everywhere} finding{comparison.everywhere === 1 ? '' : 's'} appear{comparison.everywhere === 1 ? 's' : ''} in every one.
            </p>
            {comparison.differing.length > 0 && (
              <ul className="flex flex-col gap-1.5 text-sm">
                {comparison.differing.map((f) => (
                  <li key={f.dedupeKey} className="flex flex-col gap-0.5" data-testid={`${name}-finding`} data-rule-id={f.ruleId}>
                    <span className={TONE[f.severity]}>{f.title}</span>
                    <span className="text-xs text-fg-2">
                      in {f.presentAt.map(label).join(', ')} · not in {f.absentAt.map(label).join(', ')}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <p className="text-xs text-fg-2">{footnote}</p>
        </div>
      )}
    </div>
  );
}

interface Props {
  onRunViewports: () => void;
  onRunSchemes: () => void;
  /** A scan is going on already. */
  scanning: boolean;
}

/** The same page under other conditions, through the opt-in debugger permission: other screen sizes, and the light and dark color schemes. */
export function ViewsPanel({ onRunViewports, onRunSchemes, scanning }: Props) {
  const sizes = useSyncExternalStore(viewportStore.subscribe, viewportStore.getState);
  const schemes = useSyncExternalStore(schemeStore.subscribe, schemeStore.getState);
  const other = (r: { status: string }) => r.status === 'running';
  return (
    <div className="space-y-6" data-testid="views-panel">
      <Section
        store={viewportStore}
        name="viewport"
        title="Screen sizes"
        intro={`Shows this page at ${VIEWPORT_PRESETS.map((p) => p.label).join(', ')} and scans each. It uses the browser's debugger, so Chrome asks for permission once and shows “started debugging this browser” while it runs. The page is put back afterwards. If you have DevTools device mode on, turn it off first: ending the run clears it.`}
        start="Scan at other sizes"
        onRun={onRunViewports}
        busy={scanning || other(schemes)}
        columnTitle="Size"
        footnote="Each size was scanned fully, with the accessibility checks. The report above is the page at its real size."
      />
      <Section
        store={schemeStore}
        name="scheme"
        title="Light and dark"
        intro="Shows this page with a light and then a dark color scheme preferred, and scans each, so text that is readable in one and not the other shows up. It uses the same debugger permission and bar as screen sizes, and the page's own setting is put back afterwards. Pages that do not change with the color scheme will give the same result twice."
        start="Scan light and dark"
        onRun={onRunSchemes}
        busy={scanning || other(sizes)}
        columnTitle="Scheme"
        footnote="Each scheme was scanned fully, with the accessibility checks. The report above is the page as your browser shows it."
      />
    </div>
  );
}
