import { describe, expect, it } from 'vitest';
import { compareSizes } from '../../src/analyzers/viewport-compare';
import { createEmulationStore, schemeSteps, viewportSteps } from '../../src/devtools/panel/stores/emulation-store';
import type { AuditIssue, AuditReport } from '../../src/types/audit';
import type { PanelToWorker } from '../../src/types/messages';

const issue = (key: string, severity: AuditIssue['severity'] = 'warning'): AuditIssue =>
  ({ dedupeKey: key, ruleId: key.split('::')[0]!, severity, title: `T ${key}`, outcome: 'fail' }) as AuditIssue;
const report = (score: number, issues: AuditIssue[] = [], critical: AuditIssue[] = []): AuditReport =>
  ({ score, issues, criticalIssues: critical, needsReview: [], viewport: { label: 'desktop', width: 1000, height: 800, emulated: false } }) as unknown as AuditReport;

describe('comparing screen sizes', () => {
  const sizes = [
    { id: 'mobile', label: 'Mobile', report: report(70, [issue('a::x'), issue('b::x', 'info')], [issue('c::x', 'critical')]) },
    { id: 'tablet', label: 'Tablet', report: report(85, [issue('a::x')]) },
    { id: 'desktop', label: 'Desktop', report: report(95, [issue('a::x'), issue('d::x', 'warning')]) },
  ];
  const c = compareSizes(sizes);

  it('summarises each size', () => {
    expect(c.sizes).toEqual([
      { id: 'mobile', label: 'Mobile', score: 70, critical: 1, issues: 2, needsReview: 0 },
      { id: 'tablet', label: 'Tablet', score: 85, critical: 0, issues: 1, needsReview: 0 },
      { id: 'desktop', label: 'Desktop', score: 95, critical: 0, issues: 2, needsReview: 0 },
    ]);
  });
  it('counts what appears everywhere and lists what only appears at some sizes, worst first', () => {
    expect(c.everywhere).toBe(1);
    expect(c.differing.map((f) => [f.dedupeKey, f.presentAt, f.absentAt])).toEqual([
      ['c::x', ['mobile'], ['tablet', 'desktop']],
      ['d::x', ['desktop'], ['mobile', 'tablet']],
      ['b::x', ['mobile'], ['tablet', 'desktop']],
    ]);
  });
  it('takes the worst severity a finding has at any size', () => {
    const r = compareSizes([
      { id: 'a', label: 'A', report: report(1, [issue('k::x', 'info')]) },
      { id: 'b', label: 'B', report: report(1, [], [issue('k::x', 'critical')]) },
    ]);
    expect(r.everywhere).toBe(1);
    expect(r.differing).toEqual([]);
  });
  it('handles one size and none', () => {
    expect(compareSizes([sizes[0]!]).differing).toEqual([]);
    expect(compareSizes([])).toEqual({ sizes: [], everywhere: 0, differing: [] });
  });
});

/** A service worker that answers every request the way the real one does. */
function harness(opts: { steps?: typeof viewportSteps; applied?: (presetId: string) => 'applied' | 'failed' | 'detached' | 'silent'; scan?: (n: number) => AuditReport | null; permission?: boolean } = {}) {
  const store = createEmulationStore();
  const sent: PanelToWorker[] = [];
  let scans = 0;
  const send = (m: PanelToWorker) => {
    sent.push(m);
    if (m.kind !== 'cdp/emulate' && m.kind !== 'cdp/scheme') return;
    const id = m.kind === 'cdp/emulate' ? m.preset.id : m.scheme;
    const outcome = opts.applied?.(id) ?? 'applied';
    if (outcome === 'silent') return;
    queueMicrotask(() =>
      store.onCdpState(
        outcome === 'applied'
          ? { kind: 'cdp/state', tabId: m.tabId, state: 'applied', presetId: id }
          : outcome === 'detached'
            ? { kind: 'cdp/state', tabId: m.tabId, state: 'detached', message: 'Debugging was cancelled from the browser bar.' }
            : { kind: 'cdp/state', tabId: m.tabId, state: 'failed', failure: 'conflict', message: 'Another debugger is attached.' },
      ),
    );
  };
  const deps = { steps: opts.steps ?? viewportSteps, tabId: 5, send, requestPermission: async () => opts.permission ?? true, scan: async () => (opts.scan ? opts.scan(++scans) : report(80 + ++scans)), applyTimeoutMs: 50 };
  return { store, sent, deps };
}

describe('running the audit', () => {
  it('runs the light and dark schemes the same way, through the same session', async () => {
    const h = harness({ steps: schemeSteps });
    await h.store.run(h.deps);
    expect(h.store.getState().results.map((r) => r.step.id)).toEqual(['light', 'dark']);
    expect(h.sent.map((m) => m.kind)).toEqual(['cdp/scheme', 'cdp/scheme', 'cdp/release']);
    expect(h.sent[1]).toMatchObject({ kind: 'cdp/scheme', scheme: 'dark', tabId: 5 });
  });
  it('shows each size, scans it, marks the reports as emulated and always releases the page', async () => {
    const h = harness();
    await h.store.run(h.deps);
    const s = h.store.getState();
    expect(s.status).toBe('done');
    expect(s.results.map((r) => r.step.id)).toEqual(['mobile', 'tablet', 'desktop']);
    expect(s.results.every((r) => r.report.viewport.emulated)).toBe(true);
    expect(h.sent.map((m) => m.kind)).toEqual(['cdp/emulate', 'cdp/emulate', 'cdp/emulate', 'cdp/release']);
  });
  it('does nothing but say so when the permission is refused', async () => {
    const h = harness({ permission: false });
    await h.store.run(h.deps);
    expect(h.store.getState()).toMatchObject({ status: 'failed', failure: { kind: 'permission' } });
    expect(h.sent).toEqual([]); // nothing was attached, so there is nothing to release
  });
  it('stops at a conflict, keeps what it has, and still releases', async () => {
    const h = harness({ applied: (id) => (id === 'tablet' ? 'failed' : 'applied') });
    await h.store.run(h.deps);
    const s = h.store.getState();
    expect(s).toMatchObject({ status: 'failed', failure: { kind: 'conflict', message: 'Another debugger is attached.' } });
    expect(s.results.map((r) => r.step.id)).toEqual(['mobile']);
    expect(h.sent.at(-1)).toMatchObject({ kind: 'cdp/release', tabId: 5 });
  });
  it('treats a cancel from the browser bar as a cancellation', async () => {
    const h = harness({ applied: (id) => (id === 'desktop' ? 'detached' : 'applied') });
    await h.store.run(h.deps);
    expect(h.store.getState().failure).toMatchObject({ kind: 'cancelled' });
    expect(h.sent.at(-1)!.kind).toBe('cdp/release');
  });
  it('stops when a scan fails', async () => {
    const h = harness({ scan: (n) => (n === 2 ? null : report(90)) });
    await h.store.run(h.deps);
    expect(h.store.getState()).toMatchObject({ status: 'failed', failure: { kind: 'scan' } });
    expect(h.store.getState().results).toHaveLength(1);
  });
  it('gives up when the worker never answers, and releases', async () => {
    const h = harness({ applied: () => 'silent' });
    await h.store.run(h.deps);
    expect(h.store.getState().failure).toMatchObject({ kind: 'error' });
    expect(h.sent.at(-1)!.kind).toBe('cdp/release');
  });
  it('ignores a late "released" instead of taking it for an answer', async () => {
    const h = harness();
    const run = h.store.run(h.deps);
    h.store.onCdpState({ kind: 'cdp/state', tabId: 5, state: 'released' });
    await run;
    expect(h.store.getState().status).toBe('done');
  });
  it('cancelling stops the run after the step in progress, releases, and shows nothing of it', async () => {
    const h = harness();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const run = h.store.run({ ...h.deps, scan: async () => { await gate; return report(90); } });
    await new Promise((r) => setTimeout(r, 5));
    h.store.cancel();
    release();
    await run;
    expect(h.store.getState().status).toBe('idle');
    expect(h.sent.filter((m) => m.kind === 'cdp/emulate')).toHaveLength(1);
    expect(h.sent.at(-1)!.kind).toBe('cdp/release');
  });
  it('does not start a second run while one is going', async () => {
    const h = harness();
    const slow = { ...h.deps, scan: async () => { await new Promise((r) => setTimeout(r, 20)); return report(90); } };
    const first = h.store.run(slow);
    await h.store.run(slow); // while the permission prompt is open, and again while running
    await new Promise((r) => setTimeout(r, 5));
    await h.store.run(slow);
    await first;
    expect(h.sent.filter((m) => m.kind === 'cdp/release')).toHaveLength(1);
  });
});
