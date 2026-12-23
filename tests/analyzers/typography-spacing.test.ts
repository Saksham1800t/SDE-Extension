import { describe, expect, it } from 'vitest';
import { discoverPatterns } from '../../src/analyzers/discovery';
import { analyzeSpacing, SPACING_RULES } from '../../src/analyzers/spacing';
import { analyzeTypography, TYPOGRAPHY_RULES } from '../../src/analyzers/typography';
import { DEFAULT_RULE_CONFIG as cfg } from '../../src/types/config';
import { el, many, type ElOpts } from './factory';

const typo = (els: ReturnType<typeof el>[]) => analyzeTypography(els, discoverPatterns(els, cfg), cfg);
const space = (els: ReturnType<typeof el>[]) => analyzeSpacing(els, discoverPatterns(els, cfg), cfg);
const text = (o: ElOpts = {}) => el({ textLength: 12, ...o, styles: { ...o.styles } });
const sized = (px: number, n: number, extra: ElOpts = {}) => many(n, () => text({ ...extra, styles: { fontSize: `${px}px`, ...extra.styles } }));
const ids = (r: { issues: { ruleId: string }[] }) => r.issues.map((i) => i.ruleId);

describe('font families', () => {
  const fam = (family: string, n: number) => many(n, () => text({ styles: { fontFamily: `${family}, sans-serif` } }));
  it('flags more than 3 families', () => {
    const r = typo([...fam('Inter', 10), ...fam('Lora', 6), ...fam('Roboto', 4), ...fam('Poppins', 3), ...fam('Oswald', 2)]);
    const issue = r.issues.find((i) => i.ruleId === TYPOGRAPHY_RULES.families)!;
    expect(issue).toMatchObject({ category: 'typography', severity: 'warning', confidence: 'likely' });
    expect(issue.evidence.count).toBe('5');
    expect(issue.occurrenceCount).toBe(5); // Poppins and Oswald elements: the least used ones
  });
  it('accepts up to 3 families', () => {
    expect(ids(typo([...fam('Inter', 10), ...fam('Lora', 6), ...fam('Roboto', 4)]))).not.toContain(TYPOGRAPHY_RULES.families);
  });
  it('does not count code or icon fonts, or one-off families', () => {
    const r = typo([...fam('Inter', 10), ...fam('Lora', 6), ...fam('Roboto', 4), ...fam('Fira Code', 5), ...fam('Font Awesome 6', 5), ...fam('Oddball', 1)]);
    expect(ids(r)).not.toContain(TYPOGRAPHY_RULES.families);
  });
});

describe('body line-height', () => {
  const para = (lineHeight: string, o: ElOpts = {}) => text({ textLength: 200, height: 80, styles: { fontSize: '16px', lineHeight }, ...o });
  it('flags a tight multi-line paragraph', () => {
    const r = typo([para('16px'), para('18px'), para('24px')]);
    const issue = r.issues.find((i) => i.ruleId === TYPOGRAPHY_RULES.lineHeight)!;
    expect(issue.occurrenceCount).toBe(2);
    expect(issue.evidence.lowestLineHeight).toBe('1');
  });
  it('ignores short labels, single lines, large display text and comfortable text', () => {
    const r = typo([text({ textLength: 10, styles: { lineHeight: '14px' } }), para('16px', { height: 18 }), para('16px', { styles: { fontSize: '40px', lineHeight: '40px' } }), para('24px')]);
    expect(ids(r)).not.toContain(TYPOGRAPHY_RULES.lineHeight);
    expect(r.applicableChecks).toBeGreaterThan(0);
  });
  it('treats line-height: normal as fine', () => {
    expect(ids(typo([para('normal')]))).not.toContain(TYPOGRAPHY_RULES.lineHeight);
  });
});

describe('off-scale font size', () => {
  const scale = [12, 15, 19, 24, 30]; // roughly x1.25
  const onScale = () => scale.flatMap((s) => sized(s, 6));
  it('flags a size between the steps of a consistent scale', () => {
    const r = typo([...onScale(), ...sized(21, 2)]);
    const issue = r.issues.find((i) => i.ruleId === TYPOGRAPHY_RULES.offScale)!;
    expect(issue).toMatchObject({ severity: 'info', occurrenceCount: 2, currentValue: '21px' });
  });
  it('accepts a size that continues the scale', () => {
    expect(ids(typo([...onScale(), ...sized(38, 1)]))).not.toContain(TYPOGRAPHY_RULES.offScale);
  });
  it('does nothing without a consistent scale (nothing to be off from)', () => {
    const r = typo([...sized(13, 6), ...sized(14, 6), ...sized(57, 6), ...sized(15.5, 1)]);
    expect(ids(r)).not.toContain(TYPOGRAPHY_RULES.offScale);
  });
  it('reports no applicable checks for a page without text', () => {
    expect(typo([el(), el()])).toEqual({ issues: [], applicableChecks: 0 });
  });
});

describe('spacing grid', () => {
  const pad = (p: string, n: number) => many(n, () => el({ styles: { padding: p } }));
  it('flags values off a 4px grid that several elements share', () => {
    const r = space([...pad('8px 16px', 20), ...pad('12px', 10), ...pad('10px', 3)]);
    const issue = r.issues.find((i) => i.ruleId === SPACING_RULES.offGrid)!;
    expect(issue).toMatchObject({ severity: 'info', confidence: 'likely', occurrenceCount: 3, currentValue: '10px' });
    expect(issue.expectedValue).toContain('12px');
  });
  it('leaves a single stray value, hairlines and centring margins alone', () => {
    const r = space([...pad('8px 16px', 20), ...pad('12px', 10), ...pad('10px', 1), ...pad('2px', 5), ...many(3, () => el({ styles: { margin: '0px 341.5px' } }))]);
    expect(ids(r)).not.toContain(SPACING_RULES.offGrid);
  });
  describe('the half step of an 8px grid', () => {
    const eight = [...pad('8px 16px', 20), ...pad('24px', 10), ...pad('32px', 8)];
    const offValues = (els: ReturnType<typeof el>[]) => space(els).issues.filter((i) => i.ruleId === SPACING_RULES.offGrid).map((i) => i.currentValue);
    it('accepts 4px, the gap between a label and its input', () => {
      expect(discoverPatterns(eight, cfg).spacing.base).toBe(8);
      expect(offValues([...eight, ...pad('4px', 6)])).toEqual([]);
    });
    it('still reports other values between the steps, and near misses of the half step', () => {
      expect(offValues([...eight, ...pad('12px', 3)])).toEqual(['12px']);
      expect(offValues([...eight, ...pad('20px', 3)])).toEqual(['20px']);
      expect(offValues([...eight, ...pad('5px', 3)])).toEqual(['5px']);
      expect(offValues([...eight, ...pad('3px', 3)])).toEqual(['3px']);
    });
    it('gives a 6px grid no half step', () => {
      const six = [...pad('6px 12px', 20), ...pad('18px', 10), ...pad('30px', 8)];
      expect(discoverPatterns(six, cfg).spacing.base).toBe(6);
      expect(offValues([...six, ...pad('3px', 3)])).toEqual(['3px']);
    });
  });
  it('has nothing to check when the page follows no grid', () => {
    const r = space([...pad('5px', 3), ...pad('7px', 3), ...pad('11px', 3), ...pad('13px', 3)]);
    expect(r.issues.filter((i) => i.ruleId === SPACING_RULES.offGrid)).toEqual([]);
  });
});

describe('corner radius', () => {
  const rad = (r: string, n: number) => many(n, () => el({ styles: { borderRadius: r } }));
  it('hints at a rarely used radius next to a consistent system', () => {
    const r = space([...rad('8px', 20), ...rad('4px', 10), ...rad('13px', 1)]);
    const issue = r.issues.find((i) => i.ruleId === SPACING_RULES.radius)!;
    expect(issue).toMatchObject({ category: 'spacing-radius', severity: 'info', confidence: 'heuristic', occurrenceCount: 1, currentValue: '13px' });
  });
  it('ignores pills and circles', () => {
    expect(ids(space([...rad('8px', 20), ...rad('9999px', 2), ...rad('50px', 0)]))).not.toContain(SPACING_RULES.radius);
  });
  it('is not applicable with fewer than 4 rounded elements', () => {
    expect(space(rad('8px', 3)).applicableChecks).toBe(0);
  });
});
