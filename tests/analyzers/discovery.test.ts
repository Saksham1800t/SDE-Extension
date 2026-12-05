import { describe, expect, it } from 'vitest';
import { discoverPatterns } from '../../src/analyzers/discovery';
import { DEFAULT_RULE_CONFIG as cfg } from '../../src/types/config';
import { el, many } from './factory';

describe('palette', () => {
  it('merges colors within DeltaE2000 2.3 and keeps distinct ones apart', () => {
    const els = [
      ...many(3, () => el({ width: 200, height: 100, styles: { backgroundColor: 'rgb(37, 99, 235)' } })),
      el({ width: 200, height: 100, styles: { backgroundColor: 'rgb(38, 99, 235)' } }), // ~ same blue
      el({ width: 200, height: 100, styles: { backgroundColor: 'rgb(220, 38, 38)' } }), // red
    ];
    const { palette } = discoverPatterns(els, cfg);
    expect(palette).toHaveLength(2);
    expect(palette[0]!.value).toBe('#2563eb');
    expect(palette[0]!.mergedValues).toEqual(['#2663eb']);
    expect(palette[1]!.value).toBe('#dc2626');
  });

  it('weights backgrounds by area, text by length, and ignores transparent and invisible elements', () => {
    const els = [
      el({ width: 1000, height: 1000, styles: { backgroundColor: 'rgb(255, 255, 255)' } }),
      el({ width: 10, height: 10, styles: { backgroundColor: 'rgb(0, 128, 0)' } }),
      el({ textLength: 50, styles: { color: 'rgb(17, 24, 39)' } }),
      el({ width: 5000, height: 5000, visible: false, styles: { backgroundColor: 'rgb(255, 0, 255)' } }),
      el({ width: 500, height: 500, styles: { backgroundColor: 'rgba(255, 0, 0, 0)' } }),
    ];
    const hexes = discoverPatterns(els, cfg).palette.map((p) => p.value);
    expect(hexes).not.toContain('#ff00ff');
    expect(hexes).not.toContain('#ff0000');
    const weight = (hex: string) => discoverPatterns(els, cfg).palette.find((p) => p.value === hex)!.usageWeight;
    expect(weight('#ffffff')).toBeGreaterThan(weight('#008000')); // area decides among backgrounds
  });

  it('assigns role hints from usage and chroma', () => {
    const els = [
      el({ width: 1000, height: 800, styles: { backgroundColor: 'rgb(255, 255, 255)' } }),
      el({ textLength: 200, styles: { color: 'rgb(17, 24, 39)' } }),
      el({ width: 120, height: 40, styles: { backgroundColor: 'rgb(37, 99, 235)' } }),
      el({ width: 400, height: 300, styles: { borderWidth: '1px', borderColor: 'rgb(209, 213, 219) rgb(209, 213, 219) rgb(209, 213, 219) rgb(209, 213, 219)' } }),
    ];
    const roles = Object.fromEntries(discoverPatterns(els, cfg).palette.map((p) => [p.value, p.roleHint]));
    expect(roles['#ffffff']).toBe('surface');
    expect(roles['#111827']).toBe('text');
    expect(roles['#2563eb']).toBe('accent');
    expect(roles['#d1d5db']).toBe('border');
  });

  it('usage weights sum to about 1 across all clusters', () => {
    const els = [
      el({ width: 500, height: 500, styles: { backgroundColor: 'rgb(255, 255, 255)' } }),
      el({ textLength: 10, styles: { color: 'rgb(0, 0, 0)' } }),
    ];
    const total = discoverPatterns(els, cfg).palette.reduce((s, p) => s + p.usageWeight, 0);
    expect(total).toBeCloseTo(1, 2);
  });

  it('returns an empty palette for an empty page', () => {
    expect(discoverPatterns([], cfg).palette).toEqual([]);
  });
});

const spaced = (values: string[]) => values.map((v) => el({ styles: { padding: v } }));

describe('spacing', () => {
  it('finds an 8px base (largest base that explains >= 80%)', () => {
    const r = discoverPatterns(spaced(['8px', '16px', '24px', '16px 32px', '8px 8px 8px 8px', '40px']), cfg).spacing;
    expect(r.base).toBe(8);
    expect(r.coverage).toBe(1);
    expect(r.scale).toEqual([8, 16, 24, 32, 40]);
  });
  it('falls back to a 4px base for a 4px system', () => {
    const r = discoverPatterns(spaced(['4px', '12px', '20px', '4px', '12px', '28px']), cfg).spacing;
    expect(r.base).toBe(4);
  });
  it('tolerates 1px off-grid values within the threshold', () => {
    const r = discoverPatterns(spaced([...Array(9).fill('16px'), '17px']), cfg).spacing;
    expect(r.base).toBe(8);
  });
  it('reports no base when nothing explains 80% of values', () => {
    const r = discoverPatterns(spaced(['5px', '7px', '11px', '13px', '15px', '9px', '3px', '19px']), cfg).spacing;
    expect(r.base).toBeNull();
    expect(r.coverage).toBeLessThan(0.8);
  });
  it('ignores zero, negative sign, auto, %, and non-px values', () => {
    const els = [el({ styles: { padding: '0px', margin: '-16px auto 8px 0px', gap: 'normal' } })];
    expect(discoverPatterns(els, cfg).spacing.scale).toEqual([8, 16]);
  });
  it('handles a page with no spacing at all', () => {
    expect(discoverPatterns([el()], cfg).spacing).toEqual({ base: null, coverage: 0, scale: [] });
  });
});

const sized = (sizes: number[]) => sizes.map((s) => el({ textLength: 5, styles: { fontSize: `${s}px`, fontWeight: '400', lineHeight: `${s * 1.5}px` } }));

describe('type scale', () => {
  it('fits a modular ratio when R2 >= 0.9', () => {
    const sizes = [12, 15, 18.75, 23.4375, 29.296875].map((n) => Math.round(n * 100) / 100);
    const t = discoverPatterns(sized(sizes), cfg).typeScale;
    expect(t.ratio).toBeCloseTo(1.25, 2);
    expect(t.fit).toBeGreaterThan(0.99);
    expect(t.steps.map((s) => s.fontSize)).toEqual(sizes);
  });
  it('reports no consistent ratio for an irregular set', () => {
    const t = discoverPatterns(sized([11, 12, 13, 24, 25, 48]), cfg).typeScale;
    expect(t.ratio).toBeNull(); // rank fit is decent but the gaps are wildly uneven
  });
  it('treats sizes within 3% as one step', () => {
    const t = discoverPatterns(sized([14, 14.4, 16, 18]), cfg).typeScale;
    expect(t.steps).toHaveLength(4); // all tuples are kept
    expect(t.ratio).not.toBeNull(); // 14/14.4 merged -> 14,16,18 are 3 regular steps
  });
  it('needs at least 3 distinct sizes', () => {
    expect(discoverPatterns(sized([14, 16]), cfg).typeScale.ratio).toBeNull();
  });
  it('counts tuples by text-bearing elements and treats line-height normal as 1.2x', () => {
    const els = [
      el({ textLength: 3, styles: { fontSize: '10px', lineHeight: 'normal' } }),
      el({ textLength: 3, styles: { fontSize: '10px', lineHeight: 'normal' } }),
      el({ textLength: 0, styles: { fontSize: '99px' } }),
    ];
    expect(discoverPatterns(els, cfg).typeScale.steps).toEqual([{ fontSize: 10, fontWeight: 400, lineHeight: 12, count: 2 }]);
  });
});

describe('fonts and radii', () => {
  it('counts first font families, unquoted', () => {
    const els = [
      el({ textLength: 1, styles: { fontFamily: '"Inter", system-ui, sans-serif' } }),
      el({ textLength: 1, styles: { fontFamily: 'Inter, Arial' } }),
      el({ textLength: 1, styles: { fontFamily: 'Georgia, serif' } }),
    ];
    expect(discoverPatterns(els, cfg).fontFamilies).toEqual([{ family: 'Inter', count: 2 }, { family: 'Georgia', count: 1 }]);
  });
  it('merges radii within 1px and skips zero', () => {
    const els = [...['6px', '6px', '7px', '8px', '16px', '0px'].map((r) => el({ styles: { borderRadius: r } }))];
    // merging is anchored to the smallest value of a bucket (no chaining): 6,6,7 -> 6; 8 stays apart
    expect(discoverPatterns(els, cfg).radii).toEqual([{ value: 6, count: 3 }, { value: 8, count: 1 }, { value: 16, count: 1 }]);
  });
  it('is marked suggestion-only and defaults variants to zero', () => {
    const d = discoverPatterns([], cfg);
    expect(d.isSuggestionOnly).toBe(true);
    expect(d.variants).toEqual({ button: 0, input: 0, card: 0, badge: 0 });
  });
});
