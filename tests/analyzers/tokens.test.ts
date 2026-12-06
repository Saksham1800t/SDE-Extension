import { describe, expect, it } from 'vitest';
import { analyze } from '../../src/analyzers';
import { analyzeTokens, TOKEN_RULES } from '../../src/analyzers/tokens';
import { resolveConfig, DEFAULT_SETTINGS, withTokens } from '../../src/analyzers/settings';
import { DEFAULT_RULE_CONFIG } from '../../src/types/config';
import type { RuleConfig } from '../../src/types/config';
import type { FrameSnapshot } from '../../src/types/snapshot';
import type { TokenSet } from '../../src/types/tokens';
import { el, many } from './factory';

const TOKENS: TokenSet = { colors: { primary: '#2563eb', ink: '#111827', surface: '#ffffff' }, spacing: { 2: 8, 4: 16 }, radii: { md: 6 }, fontSizes: { sm: 14, base: 16 } };
const cfg = (tokenSet: TokenSet | null): RuleConfig => ({ ...DEFAULT_RULE_CONFIG, tokenSet });
const run = (els: ReturnType<typeof el>[], tokens: TokenSet | null = TOKENS) => analyzeTokens(els, cfg(tokens));

describe('without tokens', () => {
  it('does nothing and counts no checks', () => {
    const r = run(many(5, () => el({ styles: { backgroundColor: 'rgb(255, 0, 0)' } })), null);
    expect(r).toEqual({ issues: [], applicableChecks: {} });
  });
  it('treats an empty set like no set for the checks it has no values for', () => {
    const r = run(many(5, () => el({ styles: { backgroundColor: 'rgb(255, 0, 0)' } })), { colors: {}, spacing: {}, radii: {}, fontSizes: {} });
    expect(r.issues).toEqual([]);
    expect(r.applicableChecks).toEqual({});
  });
});

describe('colors', () => {
  const red = (n: number) => many(n, () => el({ textLength: 5, styles: { color: 'rgb(220, 38, 38)', backgroundColor: 'rgb(255, 255, 255)' } }));
  it('reports a color that is not close to any token, with the nearest token and the tier', () => {
    const r = run(red(3));
    expect(r.applicableChecks['color-token']).toBe(1);
    expect(r.issues).toHaveLength(1);
    expect(r.issues[0]).toMatchObject({ ruleId: TOKEN_RULES.color, category: 'color-token', severity: 'info', confidence: 'likely', occurrenceCount: 3, currentValue: '#dc2626' });
    expect(r.issues[0]!.title).toContain('not in your color tokens');
    expect(r.issues[0]!.evidence.provenance).toContain('value-match');
    expect(r.issues[0]!.evidence.nearestToken).toMatch(/^(primary|ink|surface) #/);
    expect(r.issues[0]!.explanation).toContain('not in your token set');
  });
  it('never claims a hardcoded value where a token exists', () => {
    const r = run(red(3));
    expect(JSON.stringify(r.issues)).not.toMatch(/hardcoded|hard-coded/i);
  });
  it('accepts colors within one just-noticeable difference of a token', () => {
    const near = many(4, () => el({ textLength: 5, styles: { color: 'rgb(38, 100, 236)', backgroundColor: 'rgb(255, 255, 255)' } }));
    expect(run(near).issues).toEqual([]);
  });
  it('needs at least two elements', () => {
    expect(run(red(1)).issues).toEqual([]);
  });
  it('ignores see-through backgrounds, the text color of elements without text, and borders without width', () => {
    const els = many(4, () => el({ textLength: 0, styles: { color: 'rgb(220, 38, 38)', backgroundColor: 'rgba(220, 38, 38, 0.2)', borderColor: 'rgb(0, 128, 0)', borderWidth: '0px' } }));
    expect(run(els).issues).toEqual([]);
  });
  it('checks border colors when there is a border', () => {
    const els = many(3, () => el({ styles: { backgroundColor: 'rgb(255, 255, 255)', borderColor: 'rgb(0, 128, 0)', borderWidth: '1px' } }));
    expect(run(els).issues[0]).toMatchObject({ currentValue: '#008000' });
  });
  it('skips hidden elements', () => {
    expect(run(many(4, () => el({ visible: false, textLength: 5, styles: { color: 'rgb(220, 38, 38)' } }))).issues).toEqual([]);
  });
  it('lists the most used off-token colors first and caps the list', () => {
    const els = Array.from({ length: 10 }, (_, i) => many(2 + i, () => el({ styles: { backgroundColor: `rgb(${200 + i}, ${10 * i}, 50)` } }))).flat();
    const r = run(els);
    expect(r.issues.length).toBeLessThanOrEqual(6);
    const counts = r.issues.map((i) => i.occurrenceCount);
    expect(counts).toEqual([...counts].sort((a, b) => b - a));
  });
});

describe('lengths', () => {
  it('reports spacing that is not a token value, within half a pixel', () => {
    const els = [...many(3, () => el({ styles: { padding: '13px' } })), ...many(3, () => el({ styles: { padding: '16px 8.4px' } }))];
    const r = run(els);
    expect(r.issues.map((i) => i.currentValue)).toEqual(['13px']);
    expect(r.issues[0]).toMatchObject({ ruleId: TOKEN_RULES.spacing, category: 'spacing-radius', expectedValue: '16px or another spacing token' });
    expect(r.applicableChecks['spacing-radius']).toBe(2);
  });
  it('ignores hairlines and huge computed values', () => {
    expect(run(many(4, () => el({ styles: { margin: '1px 200px' } }))).issues).toEqual([]);
  });
  it('reports a radius that is not a token, but not pills', () => {
    const r = run([...many(3, () => el({ styles: { borderRadius: '10px' } })), ...many(3, () => el({ styles: { borderRadius: '9999px' } })), ...many(3, () => el({ styles: { borderRadius: '6px' } }))]);
    expect(r.issues.filter((i) => i.ruleId === TOKEN_RULES.radius).map((i) => [i.ruleId, i.currentValue])).toEqual([[TOKEN_RULES.radius, '10px']]);
  });
  it('reports a font size that is not a token, for text only', () => {
    const r = run([...many(3, () => el({ textLength: 9, styles: { fontSize: '17px' } })), ...many(3, () => el({ textLength: 0, styles: { fontSize: '30px' } })), ...many(3, () => el({ textLength: 9, styles: { fontSize: '16px' } }))]);
    expect(r.issues.filter((i) => i.ruleId === TOKEN_RULES.fontSize).map((i) => [i.ruleId, i.category, i.currentValue])).toEqual([[TOKEN_RULES.fontSize, 'typography', '17px']]);
  });
  it('only runs the checks it has tokens for', () => {
    const r = run(many(4, () => el({ textLength: 9, styles: { padding: '13px', borderRadius: '10px', fontSize: '17px' } })), { colors: {}, spacing: { a: 8 }, radii: {}, fontSizes: {} });
    expect(r.issues.map((i) => i.ruleId)).toEqual([TOKEN_RULES.spacing]);
    expect(r.applicableChecks).toEqual({ 'spacing-radius': 1 });
  });
});

describe('through analyze() and settings', () => {
  const frame = (elements: ReturnType<typeof el>[]): FrameSnapshot => ({
    frameId: 0, origin: 'https://x.test', url: 'https://x.test/', context: 'main', viewport: { width: 1280, height: 800 }, documentScroll: { scrollWidth: 1280, clientWidth: 1280 },
    closedShadowRootsScanned: 0, excludedSubtrees: 0, elements,
  });
  const page = () => [el({ id: 'root' }), ...many(5, () => el({ parentId: 'root', styles: { backgroundColor: 'rgb(220, 38, 38)' } }))];

  it('scores the color-token category only once tokens are set', () => {
    const without = analyze([frame(page())], false);
    expect(without.report.categoryScores['color-token'].score).toBeNull();
    expect(without.report.coverage.provenanceSource).toBe('unknown');

    const withTokens_ = analyze([frame(page())], false, { config: resolveConfig(withTokens(DEFAULT_SETTINGS, TOKENS)) });
    expect(withTokens_.report.categoryScores['color-token'].score).toBeLessThan(100);
    expect(withTokens_.report.issues.map((i) => i.ruleId)).toContain(TOKEN_RULES.color);
    expect(withTokens_.report.coverage.provenanceSource).toBe('value-match');
  });
  it('gives full marks when everything matches', () => {
    const matching = [el({ id: 'root' }), ...many(5, () => el({ parentId: 'root', styles: { backgroundColor: 'rgb(37, 99, 235)' } }))];
    const r = analyze([frame(matching)], false, { config: cfg({ ...TOKENS, spacing: {}, radii: {}, fontSizes: {} }) });
    expect(r.report.categoryScores['color-token'].score).toBe(100);
  });
  it('can be muted like any rule', () => {
    const muted = { ...resolveConfig(withTokens(DEFAULT_SETTINGS, TOKENS)), mutedRules: [TOKEN_RULES.color] };
    expect(analyze([frame(page())], false, { config: muted }).report.issues.map((i) => i.ruleId)).not.toContain(TOKEN_RULES.color);
  });
});
