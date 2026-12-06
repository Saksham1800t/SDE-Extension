import { describe, expect, it } from 'vitest';
import { clusterComponents, clusterIssues, detectComponent } from '../../src/analyzers/component-cluster';
import { DEFAULT_RULE_CONFIG as cfg } from '../../src/types/config';
import { el, many, type ElOpts } from './factory';

const BLUE = 'rgb(37, 99, 235)';
const STYLE = { borderRadius: '6px', padding: '8px 16px', fontSize: '14px', fontWeight: '500', borderWidth: '0px', backgroundColor: BLUE };

const btn = (o: ElOpts = {}) => el({ tag: 'button', role: 'button', height: 36, width: 90, textLength: 4, ...o, styles: { ...STYLE, ...o.styles } });
const buttons = (n: number, o: ElOpts = {}) => many(n, () => btn(o));
const analyze = (els: ReturnType<typeof btn>[]) => clusterComponents(els, cfg);

describe('detection', () => {
  const detect = (o: ElOpts) => detectComponent(el(o), cfg);
  it('detects native and ARIA buttons as definite', () => {
    expect(detect({ tag: 'button' })).toEqual({ type: 'button', form: 'button', confidence: 'definite' });
    expect(detect({ tag: 'input', inputType: 'submit' })).toEqual({ type: 'button', form: 'input', confidence: 'definite' });
    expect(detect({ tag: 'div', role: 'button' })).toEqual({ type: 'button', form: 'aria', confidence: 'definite' });
  });
  it('detects text inputs, textareas and selects', () => {
    expect(detect({ tag: 'input', inputType: 'email' })).toMatchObject({ type: 'input', form: 'input' });
    expect(detect({ tag: 'textarea' })).toMatchObject({ type: 'input', form: 'textarea' });
    expect(detect({ tag: 'select' })).toMatchObject({ type: 'select' });
    expect(detect({ tag: 'div', role: 'combobox' })).toMatchObject({ type: 'select', form: 'aria' });
    expect(detect({ tag: 'div', role: 'textbox' })).toMatchObject({ type: 'input', form: 'aria' });
  });
  it('ignores checkboxes, radios, files and plain elements', () => {
    for (const inputType of ['checkbox', 'radio', 'file', 'range', 'color', 'hidden']) expect(detect({ tag: 'input', inputType })).toBeNull();
    expect(detect({ tag: 'div' })).toBeNull();
    expect(detect({ tag: 'a', role: 'link' })).toBeNull(); // plain link
  });
  describe('styled links', () => {
    const link = (styles: ElOpts['styles']) => ({ tag: 'a', role: 'link', styles: { display: 'inline-block', padding: '8px 16px', backgroundColor: BLUE, ...styles } });
    it('is a likely button with padding >= 6px on both axes and a background', () => {
      expect(detect(link({}))).toEqual({ type: 'button', form: 'link', confidence: 'likely' });
    });
    it('also accepts a border instead of a background', () => {
      expect(detect(link({ backgroundColor: 'rgba(0, 0, 0, 0)', borderWidth: '1px' }))).toMatchObject({ form: 'link' });
    });
    it.each([
      ['too little vertical padding', { padding: '2px 16px' }],
      ['too little horizontal padding', { padding: '8px 2px' }],
      ['no background or border', { backgroundColor: 'rgba(0, 0, 0, 0)' }],
      ['inline display', { display: 'inline' }],
    ])('is not a button with %s', (_n, styles) => expect(detect(link(styles))).toBeNull());
    it('accepts a blockified link (flex item) only when it is button-sized', () => {
      expect(detect({ ...link({ display: 'block' }), height: 36 })).toMatchObject({ form: 'link' });
      expect(detect({ ...link({ display: 'block' }), height: 120 })).toBeNull(); // a card-like link
    });
    it.each([
    ])('is not a button with %s', (_n, styles) => expect(detect(link(styles))).toBeNull());
  });
});

describe('grouping', () => {
  it('splits by size bucket (sm < 32, md 32-44, lg > 44)', () => {
    const a = analyze([...buttons(4, { height: 28 }), ...buttons(4, { height: 36 }), ...buttons(4, { height: 44 }), ...buttons(4, { height: 48 })]);
    expect(a.clusters.map((c) => c.sizeBucket).sort()).toEqual(['lg', 'md', 'sm']);
    expect(a.clusters.find((c) => c.sizeBucket === 'md')!.totalInstances).toBe(8); // 36 and 44 are both medium
  });
  it('keeps primary, secondary and ghost buttons apart and reports the variant count', () => {
    const a = analyze([
      ...buttons(4), ...buttons(4, { styles: { backgroundColor: 'rgb(229, 231, 235)' } }), ...buttons(4, { styles: { backgroundColor: 'rgba(0, 0, 0, 0)', borderWidth: '1px' } }),
    ]);
    expect(a.clusters).toHaveLength(3);
    expect(a.variants.button).toBe(3);
    expect(a.issues).toEqual([]); // different variants are never flagged against each other
  });
  it('treats near-identical backgrounds (DeltaE < 5) as one variant', () => {
    const a = analyze([...buttons(4), ...buttons(1, { styles: { backgroundColor: 'rgb(38, 100, 236)' } })]);
    expect(a.clusters).toHaveLength(1);
    expect(a.clusters[0]!.totalInstances).toBe(5);
    expect(a.variants.button).toBe(1);
  });
  it('does not compare native buttons with styled links or custom role=button', () => {
    const link = (o: ElOpts = {}) => el({ tag: 'a', role: 'link', height: 36, width: 90, ...o, styles: { display: 'inline-block', ...STYLE, ...o.styles } });
    const a = analyze([...buttons(4), ...many(4, () => link()), ...many(4, () => el({ tag: 'div', role: 'button', height: 36, styles: STYLE }))]);
    expect(a.clusters).toHaveLength(3);
    expect(a.clusters.map((c) => c.detectionConfidence).sort()).toEqual(['definite', 'definite', 'likely']);
  });
  it('separates buttons, inputs and selects and ignores hidden elements', () => {
    const a = analyze([...buttons(4), ...many(4, () => el({ tag: 'input', inputType: 'text', height: 36 })), ...many(4, () => el({ tag: 'select', height: 36 })), ...buttons(3, { visible: false })]);
    expect(a.clusters.map((c) => c.componentType).sort()).toEqual(['button', 'input', 'select']);
    expect(a.clusters.find((c) => c.componentType === 'button')!.totalInstances).toBe(4);
  });
});

describe('outliers', () => {
  it('flags the member whose value differs from the mode, with property-level diffs', () => {
    const odd = btn({ styles: { borderRadius: '2px' } });
    const { clusters, issues } = analyze([...buttons(7), odd]);
    const c = clusters[0]!;
    expect(c.outliers).toHaveLength(1);
    expect(c.outliers[0]).toMatchObject({ elementId: odd.id, diffs: { 'border-radius': { actual: '2px', expected: '6px' } } });
    expect(c.recommendedSpec['border-radius']).toEqual({ value: '6px', share: 0.875 });
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ ruleId: 'component/outlier-border-radius', category: 'component-consistency', severity: 'warning', occurrenceCount: 1, expectedValue: '6px', currentValue: '2px' });
    expect(issues[0]!.fix).toContain('border-radius to 6px');
  });
  it('compares padding shorthands after normalising them', () => {
    const same = btn({ styles: { padding: '8px 16px 8px 16px' } });
    const odd = btn({ styles: { padding: '12px 16px' } });
    const { clusters } = analyze([...buttons(6), same, odd]);
    expect(clusters[0]!.outliers.map((o) => o.elementId)).toEqual([odd.id]);
    expect(clusters[0]!.outliers[0]!.diffs.padding).toEqual({ actual: '12px 16px', expected: '8px 16px' });
  });
  it('ignores sub-half-pixel noise', () => {
    const { clusters } = analyze([...buttons(6), btn({ height: 36.2 }), btn({ styles: { fontSize: '14.1px' } })]);
    expect(clusters[0]!.outliers).toEqual([]);
  });
  it('flags a real 1px drift', () => {
    const { clusters } = analyze([...buttons(6), btn({ styles: { fontSize: '15px' } })]);
    expect(clusters[0]!.outliers[0]!.diffs['font-size']).toEqual({ actual: '15px', expected: '14px' });
  });
  it('finds each differing property but reports the same outlying elements as one issue', () => {
    const odd = btn({ styles: { borderRadius: '0px', fontWeight: '700' } });
    const { clusters, issues } = analyze([...buttons(6), odd]);
    expect(Object.keys(clusters[0]!.outliers[0]!.diffs).sort()).toEqual(['border-radius', 'font-weight']);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ ruleId: 'component/outlier-multiple', occurrenceCount: 1, evidence: { property: 'border-radius,font-weight' } });
    expect(issues[0]!.title).toContain('2 properties');
  });
  it('keeps separate issues when different elements differ in different properties', () => {
    const { issues } = analyze([...buttons(8), btn({ styles: { borderRadius: '0px' } }), btn({ styles: { fontWeight: '700' } })]);
    expect(issues.map((i) => i.ruleId).sort()).toEqual(['component/outlier-border-radius', 'component/outlier-font-weight']);
  });
  describe('icon-only buttons', () => {
    const icon = (o: ElOpts = {}) => btn({ width: 36, height: 36, hasText: false, ...o });
    const labelled = (o: ElOpts = {}) => btn({ hasText: true, ...o });
    it('are compared apart from labelled buttons', () => {
      const pill = { styles: { borderRadius: '999px', fontWeight: '600', padding: '6px 16px' } };
      const { clusters, issues } = analyze([...many(8, () => icon()), ...many(5, () => labelled({ width: 90, height: 36, ...pill }))]);
      expect(clusters.map((c) => c.clusterId).sort()).toEqual(['button:button:md:#2563eb', 'button:button:md:#2563eb:icon']);
      expect(clusters.every((c) => c.outliers.length === 0)).toBe(true);
      expect(issues).toEqual([]);
    });
    it('treats a square button whose label is only for screen readers as icon-only', () => {
      const { clusters } = analyze([...many(4, () => icon()), btn({ width: 36, height: 36, hasText: true })]);
      expect(clusters).toHaveLength(1);
      expect(clusters[0]!.totalInstances).toBe(5);
    });
    it('leaves buttons alone when the scanner did not say whether they hold text', () => {
      expect(analyze(buttons(5)).clusters[0]!.clusterId).toBe('button:button:md:#2563eb');
    });
  });
  it('needs at least 4 members', () => {
    const { clusters, analyzedClusters } = analyze([...buttons(2), btn({ styles: { borderRadius: '0px' } })]);
    expect(clusters[0]!.outliers).toEqual([]);
    expect(clusters[0]!.consistencyScore).toBe(100);
    expect(analyzedClusters).toBe(0);
  });
  it('needs the mode to cover at least 60% of the group', () => {
    const mixed = [...buttons(2), ...many(2, () => btn({ styles: { borderRadius: '12px' } })), btn({ styles: { borderRadius: '0px' } })]; // 40/40/20
    expect(analyze(mixed).clusters[0]!.outliers).toEqual([]);
    const solid = [...buttons(3), ...many(2, () => btn({ styles: { borderRadius: '12px' } }))]; // exactly 60%
    expect(analyze(solid).clusters[0]!.outliers).toHaveLength(2);
  });
  it('counts a cluster of identical members as fully consistent and analysed', () => {
    const a = analyze(buttons(5));
    expect(a.clusters[0]).toMatchObject({ consistencyScore: 100, outliers: [] });
    expect(a.analyzedClusters).toBe(1);
    expect(a.issues).toEqual([]);
  });
  it('keeps the source hint on outliers', () => {
    const odd = { ...btn({ styles: { borderRadius: '0px' } }), sourceHint: 'src/Button.tsx:12:4' };
    expect(analyze([...buttons(5), odd]).clusters[0]!.outliers[0]!.sourceHint).toBe('src/Button.tsx:12:4');
  });
});

describe('consistency score and ranking', () => {
  it('score = 100 x (1 - deviations / (members x properties))', () => {
    // 1 of 8 members deviates on 2 of 6 properties: 2 / 48
    const { clusters } = analyze([...buttons(7), btn({ styles: { borderRadius: '0px', fontWeight: '700' } })]);
    expect(clusters[0]!.consistencyScore).toBe(95.8);
  });
  it('sorts worst cluster first', () => {
    const good = buttons(6);
    const bad = [...buttons(6, { styles: { backgroundColor: 'rgb(229, 231, 235)' } }), btn({ styles: { backgroundColor: 'rgb(229, 231, 235)', borderRadius: '0px', padding: '1px', fontSize: '30px' } })];
    const { clusters } = analyze([...good, ...bad]);
    expect(clusters.map((c) => c.consistencyScore)).toEqual([...clusters.map((c) => c.consistencyScore)].sort((a, b) => a - b));
    expect(clusters[0]!.consistencyScore).toBeLessThan(clusters[1]!.consistencyScore);
  });
  it('is deterministic', () => {
    const els = [...buttons(7), btn({ styles: { borderRadius: '0px' } })];
    expect(analyze(els)).toEqual(analyze(els));
  });
});

describe('issue confidence', () => {
  it('is likely for definite detections and heuristic for styled links', () => {
    const odd = { styles: { borderRadius: '0px' } };
    const nativeIssue = analyze([...buttons(6), btn(odd)]).issues[0]!;
    const link = (o: ElOpts = {}) => el({ tag: 'a', role: 'link', height: 36, ...o, styles: { display: 'inline-block', ...STYLE, ...o.styles } });
    const linkIssue = analyze([...many(6, () => link()), link(odd)] as ReturnType<typeof btn>[]).issues[0]!;
    expect(nativeIssue.confidence).toBe('likely');
    expect(linkIssue.confidence).toBe('heuristic');
  });
  it('caps listed elements but keeps the real count', () => {
    const odd = many(40, () => btn({ styles: { borderRadius: '0px' } }));
    const c = analyze([...buttons(100), ...odd]).clusters[0]!;
    const [issue] = clusterIssues(c, cfg);
    expect(issue!.occurrenceCount).toBe(40);
    expect(issue!.elementIds).toHaveLength(cfg.issueElementCap);
  });
});
