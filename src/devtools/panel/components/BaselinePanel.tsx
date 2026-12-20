import { useState, useSyncExternalStore } from 'react';
import { baselinesFor, diffIsEmpty, diffReport, type RegressionDiff } from '../../../analyzers/baseline';
import type { AuditReport } from '../../../types/audit';
import type { Baseline } from '../../../types/baseline';
import { baselineStore } from '../stores/baseline-store';
import { comparisonFileName, renderComparison } from '../utils/comparison-export';
import { ExportControls } from './ExportSection';
import { btnPrimary, btnSecondary, InfoIcon, SectionTitle } from './ui';

interface Props {
  report: AuditReport;
  /** The accessibility checks and the whole page are done: only then is a scan fit to be saved or compared. */
  complete: boolean;
}

const signed = (n: number): string => (n > 0 ? `+${n}` : `${n}`);
const when = (t: number): string => new Date(t).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const CATEGORY_LABEL: Record<string, string> = {
  accessibility: 'Accessibility',
  'layout-responsive': 'Layout',
  'component-consistency': 'Components',
  'color-token': 'Colors and tokens',
  typography: 'Typography',
  'spacing-radius': 'Spacing and radius',
  'ai-slop-heuristic': 'Generic-look heuristics',
};

function Comparison({ diff, baseline }: { diff: RegressionDiff; baseline: Baseline }) {
  const nothing = diffIsEmpty(diff);
  return (
    <div className="space-y-3" data-testid="baseline-diff" data-regressed={diff.regressed ? 'true' : 'false'}>
      {diff.recalibrated && (
        <p className="flex items-start gap-1.5 rounded-lg border border-warn-line bg-warn-bg px-3 py-2 text-sm text-warn" data-testid="baseline-recalibrated">
          <InfoIcon size={14} className="mt-0.5 shrink-0" />
          <span>Scoring was recalibrated since “{baseline.name}” was saved, so scores are not compared. Findings still are.</span>
        </p>
      )}
      <p className={`text-sm font-semibold ${diff.regressed ? 'text-err' : 'text-ok'}`} role="status" data-testid="baseline-verdict">
        {nothing ? 'No changes since this baseline.' : diff.regressed ? 'Regression: something got worse since this baseline.' : 'No regression: nothing got worse since this baseline.'}
      </p>
      {diff.scoreDelta !== null && (
        <p className="text-sm text-fg-2" data-testid="baseline-score">
          Score {baseline.score} → <strong className="text-fg">{baseline.score + diff.scoreDelta}</strong> ({signed(diff.scoreDelta)})
        </p>
      )}
      {diff.categoryDeltas.length > 0 && (
        <ul className="flex flex-col gap-1 text-sm" data-testid="baseline-categories">
          {diff.categoryDeltas.map((c) => (
            <li key={c.category} className="flex justify-between gap-2">
              <span>{CATEGORY_LABEL[c.category] ?? c.category}</span>
              <span className={`tabular-nums ${c.delta < 0 ? 'text-err' : 'text-ok'}`}>{c.before} → {c.after} ({signed(c.delta)})</span>
            </li>
          ))}
        </ul>
      )}
      <Group title="New findings" tone="err" testId="baseline-added" items={diff.added.map((i) => ({ key: i.dedupeKey, text: i.title, note: i.severity }))} />
      <Group title="Resolved" tone="ok" testId="baseline-resolved" items={diff.resolved.map((i) => ({ key: i.dedupeKey, text: i.title, note: i.severity }))} />
      <Group
        title="Changed"
        tone="neutral"
        testId="baseline-changed"
        items={diff.changed.map((c) => ({
          key: c.dedupeKey,
          text: c.title,
          note: [c.severity.from !== c.severity.to ? `${c.severity.from} → ${c.severity.to}` : '', c.confidence.from !== c.confidence.to ? `${c.confidence.from} → ${c.confidence.to}` : ''].filter(Boolean).join(', '),
        }))}
      />
      <Group
        title="Component groups"
        tone="neutral"
        testId="baseline-clusters"
        items={diff.clusters.map((c) => ({
          key: c.clusterId,
          text: `${c.componentType} group ${c.clusterId}`,
          note: c.change === 'new' ? 'new' : c.change === 'gone' ? 'gone' : `${c.change}: ${c.before} → ${c.after}`,
        }))}
      />
    </div>
  );
}

function Group({ title, tone, items, testId }: { title: string; tone: 'ok' | 'err' | 'neutral'; items: Array<{ key: string; text: string; note: string }>; testId: string }) {
  if (items.length === 0) return null;
  const color = tone === 'ok' ? 'text-ok' : tone === 'err' ? 'text-err' : 'text-fg';
  return (
    <div className="space-y-1" data-testid={testId}>
      <h4 className={`text-xs font-semibold uppercase tracking-wide ${color}`}>
        {title} ({items.length})
      </h4>
      <ul className="flex flex-col gap-1 text-sm">
        {items.map((i) => (
          <li key={i.key} className="flex justify-between gap-2">
            <span>{i.text}</span>
            {i.note && <span className="shrink-0 text-xs text-fg-2">{i.note}</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}

function EditForm({ baseline, pageUrl, viewport, onDone }: { baseline: Baseline; pageUrl: string; viewport: Baseline['viewportLabel']; onDone: () => void }) {
  const [name, setName] = useState(baseline.name);
  const [pattern, setPattern] = useState(baseline.urlPattern);
  const [size, setSize] = useState<'here' | 'any'>(baseline.viewportLabel === 'any' ? 'any' : 'here');
  const [error, setError] = useState<string | null>(null);
  const save = () => {
    const problem = baselineStore.update(baseline.id, { name, urlPattern: pattern, viewportLabel: size === 'any' ? 'any' : viewport }, pageUrl, viewport);
    if (problem) setError(problem);
    else onDone();
  };
  const input = 'w-full rounded-md border border-line-strong bg-surface px-2 py-1.5 text-sm';
  return (
    <div className="space-y-2 rounded-lg border border-line p-3" data-testid="baseline-edit-form">
      <label className="block space-y-1 text-sm">
        <span className="font-medium">Name</span>
        <input type="text" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} className={input} data-testid="baseline-edit-name" />
      </label>
      <label className="block space-y-1 text-sm">
        <span className="font-medium">Applies to</span>
        <input type="text" value={pattern} maxLength={300} onChange={(e) => setPattern(e.target.value)} className={input} data-testid="baseline-edit-pattern" />
        <span className="block text-xs text-fg-2">Use * for any part that changes, for example https://shop.test/products/*. It must match this page.</span>
      </label>
      <label className="block space-y-1 text-sm">
        <span className="font-medium">Screen size</span>
        <select value={size} onChange={(e) => setSize(e.target.value === 'any' ? 'any' : 'here')} className={input} data-testid="baseline-edit-size">
          <option value="here">Only this screen size ({viewport})</option>
          <option value="any">Any screen size</option>
        </select>
        <span className="block text-xs text-fg-2">At another size a page lays out differently, so layout and component findings can differ without anything having got worse.</span>
      </label>
      {error && (
        <p role="alert" className="text-sm text-err" data-testid="baseline-edit-error">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <button type="button" className={btnPrimary} onClick={save} data-testid="baseline-edit-save">
          Save changes
        </button>
        <button type="button" className={btnSecondary} onClick={onDone} data-testid="baseline-edit-cancel">
          Cancel
        </button>
      </div>
    </div>
  );
}

/** Save the finished scan as a named baseline, and see what changed against one saved earlier for the same page and screen size. */
export function BaselinePanel({ report, complete }: Props) {
  const all = useSyncExternalStore(baselineStore.subscribe, baselineStore.getState);
  const [name, setName] = useState('');
  const [picked, setPicked] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const matching = baselinesFor(all, report);
  const selected = matching.find((b) => b.id === picked) ?? matching[0] ?? null;

  const save = () => {
    const saved = baselineStore.save(report, name);
    setName('');
    setPicked(saved.id);
  };

  return (
    <div className="space-y-4" data-testid="baseline-panel">
      <div className="space-y-2">
        <SectionTitle>Save this scan</SectionTitle>
        <p className="text-sm text-fg-2">
          Keeps the score and the list of findings for this page at this screen size, in this browser only: no selectors and no page text. A later scan is compared with it.
        </p>
        <div className="flex gap-2">
          <input
            type="text"
            value={name}
            maxLength={60}
            placeholder="Name, e.g. before the redesign"
            aria-label="Baseline name"
            onChange={(e) => setName(e.target.value)}
            className="min-w-0 flex-1 rounded-md border border-line-strong bg-surface px-2 py-1.5 text-sm"
            data-testid="baseline-name"
          />
          <button type="button" className={btnPrimary} disabled={!complete} onClick={save} data-testid="baseline-save">
            Save baseline
          </button>
        </div>
        {!complete && <p className="text-xs text-fg-2" data-testid="baseline-wait">Available once the scan and the accessibility checks have finished.</p>}
      </div>

      <div className="space-y-2">
        <SectionTitle>Compare</SectionTitle>
        {!selected ? (
          <p className="text-sm text-fg-2" data-testid="baseline-none">No baseline saved for this page at this screen size yet.</p>
        ) : (
          <>
            <div className="flex items-center gap-2">
              <select
                value={selected.id}
                onChange={(e) => {
                  setPicked(e.target.value);
                  setEditing(false);
                }}
                aria-label="Baseline to compare with"
                className="min-w-0 flex-1 rounded-md border border-line-strong bg-surface px-2 py-1.5 text-sm"
                data-testid="baseline-select"
              >
                {matching.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} · {when(b.createdAt)} · score {b.score}{b.viewportLabel === 'any' ? ' · any size' : ''}
                  </option>
                ))}
              </select>
              <button type="button" className={btnSecondary} onClick={() => setEditing((e) => !e)} data-testid="baseline-edit">
                Edit
              </button>
              <button type="button" className={btnSecondary} onClick={() => baselineStore.remove(selected.id)} data-testid="baseline-delete">
                Delete
              </button>
            </div>
            {editing && <EditForm key={selected.id} baseline={selected} pageUrl={report.url} viewport={report.viewport.label} onDone={() => setEditing(false)} />}
            {complete ? <Comparison diff={diffReport(selected, report)} baseline={selected} /> : <p className="text-sm text-fg-2">The comparison appears once the scan has finished.</p>}
            <ExportControls
              title="Export this comparison"
              blurb="Saves what changed since this baseline: the scores, the new, resolved and changed findings and the component groups that moved. It has no selectors, page text or styles, and secrets are masked. Nothing is copied or sent anywhere."
              ready={complete}
              idPrefix="compare-export"
              build={(format, opts) => ({ text: renderComparison(selected, report, diffReport(selected, report), format, opts), fileName: comparisonFileName(format, opts.now) })}
            />
          </>
        )}
      </div>
    </div>
  );
}
