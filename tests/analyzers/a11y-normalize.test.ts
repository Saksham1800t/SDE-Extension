import { describe, expect, it } from 'vitest';
import { analyze } from '../../src/analyzers';
import { normalizeAxe } from '../../src/analyzers/a11y-normalize';
import type { AxeNodeSlice, AxeRuleSlice, AxeStage } from '../../src/types/a11y';
import { DEFAULT_RULE_CONFIG as cfg } from '../../src/types/config';
import type { ElementSnapshot, FrameSnapshot } from '../../src/types/snapshot';
import { el, type ElOpts } from './factory';

const rule = (ruleId: string, kind: AxeRuleSlice['kind'], nodes: AxeNodeSlice[], o: Partial<AxeRuleSlice> = {}): AxeRuleSlice => ({
  ruleId, kind, impact: 'serious', help: `Help for ${ruleId}`, description: `Description of ${ruleId}.`, helpUrl: `https://dequeuniversity.com/rules/axe/4.14/${ruleId}`,
  tags: ['wcag2aa', 'wcag143'], nodes, ...o,
});
const stage = (rules: AxeRuleSlice[], status: AxeStage['status'] = 'done'): AxeStage => ({ status, frames: [{ frameId: 0, rules }], elementsChecked: 10, axeMs: 5 });
const norm = (rules: AxeRuleSlice[], elements: ElementSnapshot[], status: AxeStage['status'] = 'done') =>
  normalizeAxe(stage(rules, status), elements, new Set(), cfg);
const contrast = (ratio: number, expected = 4.5) => ({ ratio, expected, fg: '#999999', bg: '#ffffff', fontSize: '12pt (16px)', fontWeight: 'normal' });

describe('violations', () => {
  it('become definite failing accessibility issues from axe, with element ids and our selectors', () => {
    const a = el({ id: 'a', selector: 'main > img' });
    const { issues } = norm([rule('image-alt', 'violation', [{ elementId: 'a' }])], [a]);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({
      ruleId: 'axe/image-alt', source: 'axe', category: 'accessibility', outcome: 'fail', confidence: 'definite', severity: 'warning',
      title: 'Help for image-alt', occurrenceCount: 1, elementIds: ['a'], selectors: ['main > img'], helpUrl: 'https://dequeuniversity.com/rules/axe/4.14/image-alt',
      evidence: { rule: 'image-alt', impact: 'serious', wcag: '1.4.3' },
    });
    expect(issues[0]!.fix).toMatch(/alt attribute/);
    expect(issues[0]!.criticalDomain).toBeUndefined();
  });

  it.each([
    ['critical', 'warning'], ['serious', 'warning'], ['moderate', 'info'], ['minor', 'info'], [null, 'info'],
  ] as const)('maps axe impact %s to %s', (impact, severity) => {
    const a = el({ id: 'a' });
    expect(norm([rule('some-rule', 'violation', [{ elementId: 'a' }], { impact })], [a]).issues[0]!.severity).toBe(severity);
  });

  it('merges one rule across chunks and frames, counting every element', () => {
    const els = ['a', 'b', 'c'].map((id) => el({ id }));
    const s: AxeStage = { status: 'done', elementsChecked: 3, axeMs: 1, frames: [
      { frameId: 0, rules: [rule('image-alt', 'violation', [{ elementId: 'a' }]), rule('image-alt', 'violation', [{ elementId: 'b' }])] },
      { frameId: 4, rules: [rule('image-alt', 'violation', [{ elementId: 'c' }])] },
    ] };
    const { issues } = normalizeAxe(s, els, new Set(), cfg);
    expect(issues).toHaveLength(1);
    expect(issues[0]!.occurrenceCount).toBe(3);
  });

  it('drops nodes that are not in the snapshot instead of guessing', () => {
    const a = el({ id: 'a' });
    const { issues } = norm([rule('image-alt', 'violation', [{ elementId: 'a' }, { elementId: 'ghost' }])], [a]);
    expect(issues[0]!.occurrenceCount).toBe(1);
    expect(norm([rule('image-alt', 'violation', [{ elementId: 'ghost' }])], [a]).issues).toEqual([]);
  });

  it('falls back to the axe help text for rules without a canned fix', () => {
    const a = el({ id: 'a' });
    const { issues } = norm([rule('made-up-rule', 'violation', [{ elementId: 'a' }])], [a]);
    expect(issues[0]!.fix).toBe('Help for made-up-rule. See https://dequeuniversity.com/rules/axe/4.14/made-up-rule.');
  });

  it('caps listed elements but keeps the true count', () => {
    const els = Array.from({ length: 40 }, (_, i) => el({ id: `e${i}` }));
    const { issues } = norm([rule('image-alt', 'violation', els.map((e) => ({ elementId: e.id })))], els);
    expect(issues[0]!.occurrenceCount).toBe(40);
    expect(issues[0]!.elementIds).toHaveLength(cfg.issueElementCap);
  });

  it('produces stable dedupe keys', () => {
    const a = el({ id: 'a' });
    const run = () => norm([rule('image-alt', 'violation', [{ elementId: 'a' }])], [a]).issues[0]!.dedupeKey;
    expect(run()).toBe(run());
    expect(run()).toBe('axe/image-alt::standard::all');
  });
});

describe('color-contrast severity', () => {
  const text = (id: string, o: ElOpts = {}) => el({ id, textLength: 10, ...o, styles: { fontSize: '16px', fontWeight: '400', ...o.styles } });
  const run = (nodes: AxeNodeSlice[], els: ElementSnapshot[]) => norm([rule('color-contrast', 'violation', nodes)], els).issues;

  it('is critical below 3:1 for normal text and warning from 3:1 up', () => {
    const issues = run([{ elementId: 'low', contrast: contrast(2.5) }, { elementId: 'mid', contrast: contrast(3.4) }], [text('low'), text('mid')]);
    const critical = issues.find((i) => i.severity === 'critical')!;
    const standard = issues.find((i) => i.severity === 'warning')!;
    expect(critical).toMatchObject({ criticalDomain: 'accessibility', occurrenceCount: 1, elementIds: ['low'], evidence: { ratio: '2.5:1', required: '4.5:1' } });
    expect(standard).toMatchObject({ occurrenceCount: 1, elementIds: ['mid'] });
    expect(standard.criticalDomain).toBeUndefined();
    expect(critical.dedupeKey).not.toBe(standard.dedupeKey);
  });
  it('uses 2:1 as the critical limit for large text (axe expects 3:1)', () => {
    const issues = run([{ elementId: 'a', contrast: contrast(2.5, 3) }, { elementId: 'b', contrast: contrast(1.8, 3) }], [text('a'), text('b')]);
    expect(issues.find((i) => i.severity === 'critical')!.elementIds).toEqual(['b']);
    expect(issues.find((i) => i.severity === 'warning')!.elementIds).toEqual(['a']);
  });
  it('treats big or bold text as large even when axe expected 4.5', () => {
    const big = text('big', { styles: { fontSize: '24px' } });
    expect(run([{ elementId: 'big', contrast: contrast(2.5) }], [big])[0]!.severity).toBe('warning');
  });
  it('reports the worst ratio in the evidence', () => {
    const issues = run([{ elementId: 'a', contrast: contrast(3.9) }, { elementId: 'b', contrast: contrast(3.1) }], [text('a'), text('b')]);
    expect(issues[0]!.evidence.ratio).toBe('3.1:1');
  });
});

describe('unnamed controls', () => {
  const tree = () => {
    const main = el({ id: 'main', tag: 'main' });
    const inMain = el({ id: 'btn', tag: 'button', parentId: 'main' });
    const footer = el({ id: 'footer', tag: 'footer' });
    const inFooter = el({ id: 'flink', tag: 'a', parentId: 'footer' });
    return [main, inMain, footer, inFooter];
  };
  it('is critical when the control is in the main landmark or a form, otherwise a warning', () => {
    const issues = norm([rule('button-name', 'violation', [{ elementId: 'btn' }, { elementId: 'flink' }], { impact: 'critical' })], tree()).issues;
    expect(issues.find((i) => i.severity === 'critical')).toMatchObject({ elementIds: ['btn'], criticalDomain: 'accessibility' });
    expect(issues.find((i) => i.severity === 'warning')).toMatchObject({ elementIds: ['flink'] });
  });
  it('also recognises a form ancestor and an explicit main role', () => {
    const form = el({ id: 'f', tag: 'form' });
    const field = el({ id: 'in', tag: 'input', parentId: 'f' });
    const region = el({ id: 'r', role: 'main' });
    const link = el({ id: 'l', tag: 'a', parentId: 'r' });
    const issues = norm([rule('label', 'violation', [{ elementId: 'in' }]), rule('link-name', 'violation', [{ elementId: 'l' }])], [form, field, region, link]).issues;
    expect(issues.every((i) => i.severity === 'critical')).toBe(true);
  });
  it('is not critical for a hidden control', () => {
    const main = el({ id: 'main', tag: 'main' });
    const hidden = el({ id: 'h', tag: 'button', parentId: 'main', visible: false });
    expect(norm([rule('button-name', 'violation', [{ elementId: 'h' }])], [main, hidden]).issues[0]!.severity).toBe('warning');
  });
  it('does not treat other rules inside main as critical', () => {
    const main = el({ id: 'main', tag: 'main' });
    const img = el({ id: 'i', tag: 'img', parentId: 'main' });
    expect(norm([rule('image-alt', 'violation', [{ elementId: 'i' }], { impact: 'critical' })], [main, img]).issues[0]!.severity).toBe('warning');
  });
});

describe('incomplete results', () => {
  it('become needs-review issues that explain why axe could not decide', () => {
    const a = el({ id: 'a' });
    const { issues } = norm([rule('color-contrast', 'incomplete', [{ elementId: 'a', reason: 'bgImage' }], { impact: null })], [a]);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ outcome: 'needs-review', confidence: 'heuristic', severity: 'info', source: 'axe', title: 'Needs review: Help for color-contrast', currentValue: 'undetermined' });
    expect(issues[0]!.explanation).toContain('the background is an image');
    expect(issues[0]!.fix).toMatch(/^Check this manually/);
    expect(issues[0]!.dedupeKey).toBe('axe/color-contrast::review::all');
  });
  it('lists each distinct reason once and falls back for unknown keys', () => {
    const els = ['a', 'b', 'c'].map((id) => el({ id }));
    const { issues } = norm([rule('color-contrast', 'incomplete', [{ elementId: 'a', reason: 'bgGradient' }, { elementId: 'b', reason: 'bgGradient' }, { elementId: 'c', reason: 'nope' }])], els);
    expect(issues[0]!.evidence.reasons).toBe('the background is a gradient; axe-core could not decide automatically');
  });
  it('never become failing issues and never count toward applicable checks', () => {
    const a = el({ id: 'a' });
    const r = norm([rule('color-contrast', 'incomplete', [{ elementId: 'a' }])], [a]);
    expect(r.issues.every((i) => i.outcome === 'needs-review')).toBe(true);
    expect(r.applicableChecks).toBe(0);
  });
});

describe('applicable checks and coverage', () => {
  it('counts distinct rules that passed or failed', () => {
    const a = el({ id: 'a' });
    const r = norm([
      rule('image-alt', 'violation', [{ elementId: 'a' }]), rule('image-alt', 'violation', [{ elementId: 'a' }]),
      rule('html-has-lang', 'pass', []), rule('region', 'pass', []), rule('label', 'incomplete', [{ elementId: 'a' }]),
    ], [a]);
    expect(r.applicableChecks).toBe(3);
  });
  it('a pass node-less slice never yields an issue', () => {
    expect(norm([rule('html-has-lang', 'pass', [])], []).issues).toEqual([]);
  });
  it('counts axe elements: own document, not under a closed shadow root, and only once the stage ran', () => {
    const own = el({ id: 'own' });
    const inFrame = el({ id: 'f', documentId: 'iframe-1' });
    const closed = el({ id: 'c', context: 'shadow-closed' });
    const els = [own, inFrame, closed];
    expect(normalizeAxe(stage([]), els, new Set(['c']), cfg).axeElements).toBe(1);
    expect(normalizeAxe(stage([], 'pending'), els, new Set(['c']), cfg).axeElements).toBe(0);
    expect(normalizeAxe(stage([], 'unavailable'), els, new Set(['c']), cfg).axeElements).toBe(0);
  });
});

describe('analyze with the axe stage', () => {
  const frame = (elements: ElementSnapshot[]): FrameSnapshot => ({
    frameId: 0, origin: 'http://x', url: 'http://x/', context: 'main', viewport: { width: 1000, height: 800 },
    documentScroll: { scrollWidth: 1000, clientWidth: 1000 }, closedShadowRootsScanned: 0, excludedSubtrees: 0, elements,
  });
  const main = el({ id: 'main', tag: 'main' });
  const btn = el({ id: 'btn', tag: 'button', parentId: 'main' });

  it('leaves accessibility not applicable until the stage has results, then scores it', () => {
    const before = analyze([frame([main, btn])], false);
    expect(before.report.categoryScores.accessibility.score).toBeNull();
    expect(before.a11yStatus).toBe('pending');

    const axe = stage([rule('button-name', 'violation', [{ elementId: 'btn' }], { impact: 'critical' }), rule('html-has-lang', 'pass', [])]);
    const after = analyze([frame([main, btn])], false, { axe });
    expect(after.a11yStatus).toBe('done');
    expect(after.report.categoryScores.accessibility).toMatchObject({ applicableChecks: 2, failedChecks: 1 });
    expect(after.report.criticalIssues.map((i) => i.ruleId)).toEqual(['axe/button-name']);
    // One critical accessibility issue caps the score at 70.
    expect(after.report.score).toBeLessThanOrEqual(70);
    expect(after.report.timing.axeMs).toBe(5);
    expect(after.report.coverage.a11yCoverage.axeElements).toBe(2);
  });

  it('needs-review axe results land in needsReview and change nothing', () => {
    const a = el({ id: 'a' });
    const axe = stage([rule('color-contrast', 'incomplete', [{ elementId: 'a', reason: 'bgImage' }]), rule('html-has-lang', 'pass', [])]);
    const r = analyze([frame([a])], false, { axe }).report;
    expect(r.needsReview.map((i) => i.ruleId)).toEqual(['axe/color-contrast']);
    expect(r.categoryScores.accessibility.score).toBe(100);
  });

  it('adds the native contrast check for closed shadow roots and reports it in coverage', () => {
    const host = el({ id: 'host', styles: { backgroundColor: 'rgb(255, 255, 255)' } });
    const inside = el({ id: 'in', parentId: 'host', context: 'shadow-closed', textLength: 8, styles: { color: 'rgb(170, 170, 170)' } });
    const r = analyze([frame([host, inside])], false).report;
    expect(r.criticalIssues.map((i) => i.ruleId)).toEqual(['a11y/closed-root-contrast']);
    expect(r.coverage.a11yCoverage).toMatchObject({ nativeFallbackElements: 1 });
    expect(r.categoryScores.accessibility.applicableChecks).toBe(1);
  });

  it('a muted axe rule disappears from the report and the score', () => {
    const a = el({ id: 'a' });
    const axe = stage([rule('image-alt', 'violation', [{ elementId: 'a' }])]);
    const r = analyze([frame([a])], false, { axe, config: { ...cfg, mutedRules: ['axe/image-alt'] } }).report;
    expect(r.issues).toEqual([]);
  });
});
