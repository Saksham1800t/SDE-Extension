import { describe, expect, it } from 'vitest';
import { MAX_BASELINES } from '../../src/analyzers/baseline';
import { createBaselineStore, BASELINES_KEY } from '../../src/devtools/panel/stores/baseline-store';
import { baselineFileName, MAX_BASELINE_FILE_BYTES, readBaselineFile, toBaselineFile } from '../../src/devtools/panel/utils/baseline-file';
import type { Baseline } from '../../src/types/baseline';

const baseline = (o: Partial<Baseline> = {}): Baseline => ({
  id: 'id1', name: 'before the redesign', urlPattern: 'https://shop.test/products', viewportLabel: 'desktop', schemaVersion: 3, createdAt: 1000, score: 82,
  categoryScores: { accessibility: 90, 'layout-responsive': 72, typography: null },
  issues: [{ dedupeKey: 'component/outlier-border-radius::button-9f3a1c::6px', ruleId: 'component/outlier-border-radius', severity: 'warning', confidence: 'likely', title: '1 of 8 buttons has a different corner radius', occurrences: 1 }],
  clusters: [{ clusterId: 'button-9f3a1c', componentType: 'button', consistencyScore: 87.5, totalInstances: 8 }],
  ...o,
});

const file = (b: unknown, over: Record<string, unknown> = {}) => JSON.stringify({ format: 'sde-deslop-baseline', formatVersion: 1, exportedAt: 'x', baseline: b, ...over });

describe('a baseline as a file', () => {
  it('comes back as it went out', () => {
    const b = baseline();
    expect(readBaselineFile(toBaselineFile(b, 5000))).toEqual({ baseline: b, error: null });
  });

  it('names the file by date only', () => {
    expect(baselineFileName(Date.UTC(2026, 0, 2, 3))).toBe('sde-deslop-baseline-2026-01-02.json');
  });

  it('masks secrets in every string on the way out, and leaves ordinary keys as they are', () => {
    const key = `sk-${'a1B2'.repeat(8)}`;
    const text = toBaselineFile(baseline({
      name: 'ask sam@example.com',
      urlPattern: `https://shop.test/u/${key}`,
      issues: [{ dedupeKey: `r::${key}::v`, ruleId: 'r', severity: 'info', confidence: 'definite', title: 'token sam@example.com', occurrences: 1 }],
    }), 1);
    expect(text).not.toContain(key);
    expect(text).not.toContain('sam@example.com');
    expect(toBaselineFile(baseline(), 1)).toContain('component/outlier-border-radius::button-9f3a1c::6px');
  });

  it('reads a file with a byte-order mark', () => {
    expect(readBaselineFile(`\uFEFF${toBaselineFile(baseline(), 1)}`).error).toBeNull();
  });

  it('refuses what is not a baseline file, and says which it was when that helps', () => {
    expect(readBaselineFile('not json').error).toBe('That is not a JSON file.');
    for (const bad of ['7', 'null', '[]', '{}', '{"format":"other"}']) expect(readBaselineFile(bad).error, bad).toBe('That is not a baseline file.');
    expect(readBaselineFile('{"format":"sde-deslop-report"}').error).toMatch(/exported report/);
    expect(readBaselineFile('{"format":"sde-deslop-comparison"}').error).toMatch(/exported report/);
    expect(readBaselineFile(file(baseline(), { formatVersion: 2 })).error).toMatch(/newer version/);
    expect(readBaselineFile(' '.repeat(MAX_BASELINE_FILE_BYTES + 1)).error).toMatch(/too large/);
  });

  it('refuses a damaged baseline whole rather than dropping parts of it', () => {
    const b = baseline();
    const bad: unknown[] = [
      null,
      { ...b, id: '' },
      { ...b, name: '  ' },
      { ...b, viewportLabel: 'huge' },
      { ...b, score: 140 },
      { ...b, score: -1 },
      { ...b, urlPattern: '*' },
      { ...b, urlPattern: 'https://*' },
      { ...b, urlPattern: 'products' },
      { ...b, issues: [...b.issues, { dedupeKey: 'x' }] },
      { ...b, clusters: [...b.clusters, { clusterId: 'y' }] },
      { ...b, issues: 'none' },
    ];
    for (const item of bad) expect(readBaselineFile(file(item)).baseline, JSON.stringify(item)).toBeNull();
    expect(readBaselineFile(file(b, { formatVersion: '1' })).baseline).toBeNull();
    expect(readBaselineFile(file(b)).baseline).toEqual(b);
  });

  it('keeps nothing a baseline does not have', () => {
    const read = readBaselineFile(file({ ...baseline(), selectors: ['#a'], extra: { deep: true } })).baseline!;
    expect(Object.keys(read).sort()).toEqual(Object.keys(baseline()).sort());
  });
});

describe('adding an imported baseline', () => {
  it('saves it, and leaves one already saved as it is', () => {
    const saved: Record<string, unknown> = {};
    const store = createBaselineStore({ get: async () => ({}), set: async (items: Record<string, unknown>) => void Object.assign(saved, items) });
    expect(store.add(baseline())).toBe('added');
    expect((saved[BASELINES_KEY] as Baseline[])).toHaveLength(1);
    expect(store.add(baseline({ name: 'something else' }))).toBe('exists');
    expect(store.getState()).toEqual([baseline()]);
  });

  it('does not push an older one out to make room', () => {
    const store = createBaselineStore(null);
    for (let i = 0; i < MAX_BASELINES; i++) expect(store.add(baseline({ id: `id${i}`, createdAt: i + 1 }))).toBe('added');
    expect(store.add(baseline({ id: 'one-more', createdAt: 9999 }))).toBe('full');
    expect(store.getState()).toHaveLength(MAX_BASELINES);
    expect(store.getState().some((b) => b.id === 'one-more')).toBe(false);
  });
});
