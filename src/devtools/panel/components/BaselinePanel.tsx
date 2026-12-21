import { useState, useSyncExternalStore } from 'react';
import { baselinesFor, diffIsEmpty, diffReport, MAX_BASELINES, pageKey, type RegressionDiff } from '../../../analyzers/baseline';
import type { AuditReport } from '../../../types/audit';
import type { Baseline } from '../../../types/baseline';
import { baselineStore } from '../stores/baseline-store';
import { baselineFileName, MAX_BASELINE_FILE_BYTES, readBaselineFile, toBaselineFile } from '../utils/baseline-file';
import { comparisonFileName, renderComparison } from '../utils/comparison-export';
import { downloadText } from '../utils/download';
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

interface Imported {
  /** What happened, or why the file was not taken. */
  text: string;
  failed: boolean;
  /** A baseline that is saved but does not apply to this page: offered to be moved here or removed. */
  elsewhere: string | null;
}

/** Take in a baseline file saved elsewhere. One made for another page or screen size is not listed here until it is moved. */
function ImportBaseline({ report, onImported }: { report: AuditReport; onImported: (id: string) => void }) {
  const [result, setResult] = useState<Imported | null>(null);
  const failed = (text: string) => setResult({ text, failed: true, elsewhere: null });

  const load = async (file: File | undefined) => {
    if (!file) return;
    setResult(null);
    if (file.size > MAX_BASELINE_FILE_BYTES) return failed('That file is too large to be a baseline.');
    const read = readBaselineFile(await file.text());
    if (read.error !== null) return failed(read.error);
    const outcome = baselineStore.add(read.baseline);
    if (outcome === 'full') return failed(`${MAX_BASELINES} baselines are already saved, the most that are kept. Delete one first.`);
    // One that was saved already keeps the name and pages it has here, whatever the file says.
    const saved = baselineStore.getState().find((b) => b.id === read.baseline.id) ?? read.baseline;
    const said = outcome === 'added' ? `Imported “${saved.name}”.` : `This baseline is already saved, as “${saved.name}”.`;
    if (baselinesFor([saved], report).length > 0) {
      onImported(saved.id);
      setResult({ text: said, failed: false, elsewhere: null });
    } else {
      const size = saved.viewportLabel === 'any' ? 'any screen size' : `${saved.viewportLabel} screens`;
      setResult({ text: `${said} It applies to ${saved.urlPattern} at ${size}, so it is not listed for this page.`, failed: false, elsewhere: saved.id });
    }
  };

  const moveHere = (id: string) => {
    const current = baselineStore.getState().find((b) => b.id === id);
    if (!current) return failed('That baseline is no longer saved.');
    const viewportLabel = current.viewportLabel === 'any' ? 'any' : report.viewport.label;
    const problem = baselineStore.update(id, { urlPattern: pageKey(report.url), viewportLabel }, report.url, report.viewport.label);
    if (problem) return failed(problem);
    onImported(id);
    setResult({ text: `“${current.name}” now applies to this page.`, failed: false, elsewhere: null });
  };

  return (
    <div className="space-y-2">
      <label className={`${btnSecondary} cursor-pointer`}>
        Import a baseline file
        <input type="file" accept=".json,application/json" className="sr-only" data-testid="baseline-import" onChange={(e) => { void load(e.target.files?.[0]); e.target.value = ''; }} />
      </label>
      {result && (
        <p role={result.failed ? 'alert' : 'status'} className={`break-words text-sm ${result.failed ? 'text-err' : 'text-fg-2'}`} data-testid="baseline-import-result">
          {result.text}
        </p>
      )}
      {result?.elsewhere && (
        <div className="flex gap-2">
          <button type="button" className={btnPrimary} onClick={() => moveHere(result.elsewhere!)} data-testid="baseline-import-here">
            Use it for this page
          </button>
          <button
            type="button"
            className={btnSecondary}
            onClick={() => {
              baselineStore.remove(result.elsewhere!);
              setResult(null);
            }}
            data-testid="baseline-import-remove"
          >
            Remove it
          </button>
        </div>
      )}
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
        <SectionTitle>From a file</SectionTitle>
        <p className="text-sm text-fg-2">A baseline saved with “Download” below, here or in another browser. The file is read in this browser; nothing is sent.</p>
        <ImportBaseline report={report} onImported={setPicked} />
      </div>

      <div className="space-y-2">
        <SectionTitle>Compare</SectionTitle>
        {!selected ? (
          <p className="text-sm text-fg-2" data-testid="baseline-none">No baseline saved for this page at this screen size yet.</p>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={selected.id}
                onChange={(e) => {
                  setPicked(e.target.value);
                  setEditing(false);
                }}
                aria-label="Baseline to compare with"
                className="w-full min-w-0 rounded-md border border-line-strong bg-surface px-2 py-1.5 text-sm"
                data-testid="baseline-select"
              >
                {matching.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} · {when(b.createdAt)} · score {b.score}{b.viewportLabel === 'any' ? ' · any size' : ''}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className={btnSecondary}
                onClick={() => downloadText(toBaselineFile(selected, Date.now()), baselineFileName(Date.now()), 'application/json')}
                title="Save this baseline as a file, to import in another browser. It holds the page address, the score and the findings; no selectors or page text."
                data-testid="baseline-download"
              >
                Download
              </button>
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
