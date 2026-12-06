import { describe, expect, it, vi } from 'vitest';
import { analyze } from '../../src/analyzers';
import { DEFAULT_SETTINGS, isDefault, resolveConfig, RULE_CATALOG, sanitizeSettings, THRESHOLDS, withRuleEnabled, withThreshold } from '../../src/analyzers/settings';
import { createSettingsStore, SETTINGS_KEY } from '../../src/devtools/panel/stores/settings-store';
import { DEFAULT_RULE_CONFIG } from '../../src/types/config';
import { el, many } from './factory';
import type { FrameSnapshot } from '../../src/types/snapshot';

describe('settings', () => {
  it('starts from the defaults, including the rules that ship switched off', () => {
    expect(DEFAULT_SETTINGS.mutedRules).toEqual(['typography/off-scale-font-size']);
    expect(isDefault(DEFAULT_SETTINGS)).toBe(true);
    expect(resolveConfig(DEFAULT_SETTINGS)).toEqual(DEFAULT_RULE_CONFIG);
  });
  it('switches a rule on and off without duplicates', () => {
    const on = withRuleEnabled(DEFAULT_SETTINGS, 'typography/off-scale-font-size', true);
    expect(on.mutedRules).toEqual([]);
    const off = withRuleEnabled(withRuleEnabled(on, 'layout/clipped-text', false), 'layout/clipped-text', false);
    expect(off.mutedRules).toEqual(['layout/clipped-text']);
    expect(isDefault(off)).toBe(false);
  });
  it('keeps thresholds in range and forgets values that equal the default', () => {
    const spec = THRESHOLDS.find((t) => t.key === 'maxFontFamilies')!;
    expect(withThreshold(DEFAULT_SETTINGS, 'maxFontFamilies', 99).thresholds.maxFontFamilies).toBe(spec.max);
    expect(withThreshold(DEFAULT_SETTINGS, 'maxFontFamilies', 0).thresholds.maxFontFamilies).toBe(spec.min);
    expect(withThreshold(DEFAULT_SETTINGS, 'maxFontFamilies', 4.4).thresholds.maxFontFamilies).toBe(4);
    const changed = withThreshold(DEFAULT_SETTINGS, 'maxFontFamilies', 5);
    expect(resolveConfig(changed).maxFontFamilies).toBe(5);
    expect(withThreshold(changed, 'maxFontFamilies', DEFAULT_RULE_CONFIG.maxFontFamilies).thresholds).toEqual({});
    expect(withThreshold(DEFAULT_SETTINGS, 'maxFontFamilies', Number.NaN)).toBe(DEFAULT_SETTINGS);
  });
  it('repairs whatever storage hands back', () => {
    expect(sanitizeSettings(undefined)).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings('nonsense')).toEqual(DEFAULT_SETTINGS);
    const s = sanitizeSettings({ mutedRules: ['a/b', 3, '', 'a/b'], thresholds: { maxFontFamilies: 'x', minBodyLineHeight: 1.37, bogus: 1 } });
    expect(s.mutedRules).toEqual(['a/b']);
    expect(s.thresholds).toEqual({ minBodyLineHeight: 1.35 });
  });
  it('lists every native rule once', () => {
    const ids = RULE_CATALOG.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
  it('mutes findings and changes thresholds in the analysis', () => {
    // 4 text families
    const fam = (f: string) => many(5, () => el({ textLength: 10, styles: { fontFamily: `${f}, sans-serif` } }));
    const frame: FrameSnapshot = {
      frameId: 0, origin: 'https://x.test', url: 'https://x.test/', context: 'main', viewport: { width: 1280, height: 800 }, documentScroll: { scrollWidth: 1280, clientWidth: 1280 },
      closedShadowRootsScanned: 0, excludedSubtrees: 0, elements: [...fam('Inter'), ...fam('Lora'), ...fam('Roboto'), ...fam('Poppins')],
    };
    const rules = (cfg = DEFAULT_RULE_CONFIG) => analyze([frame], false, { config: cfg }).report.issues.map((i) => i.ruleId);
    expect(rules()).toContain('typography/too-many-font-families');
    expect(rules(resolveConfig(withThreshold(DEFAULT_SETTINGS, 'maxFontFamilies', 4)))).not.toContain('typography/too-many-font-families');
    expect(rules(resolveConfig(withRuleEnabled(DEFAULT_SETTINGS, 'typography/too-many-font-families', false)))).not.toContain('typography/too-many-font-families');
  });
});

describe('settings store', () => {
  const memory = (initial: Record<string, unknown> = {}) => {
    const data = { ...initial };
    return { data, get: vi.fn(async (k: string) => ({ [k]: data[k] })), set: vi.fn(async (items: Record<string, unknown>) => void Object.assign(data, items)) };
  };
  it('loads saved settings, saves each change and notifies', async () => {
    const storage = memory({ [SETTINGS_KEY]: { mutedRules: ['layout/clipped-text'], thresholds: {} } });
    const store = createSettingsStore(storage);
    const seen = vi.fn();
    store.subscribe(seen);
    await store.load();
    expect(store.getState().mutedRules).toEqual(['layout/clipped-text']);
    store.setRuleEnabled('layout/clipped-text', true);
    store.setThreshold('maxFontFamilies', 5);
    expect(storage.data[SETTINGS_KEY]).toMatchObject({ mutedRules: [], thresholds: { maxFontFamilies: 5 } });
    store.reset();
    expect(store.getState()).toEqual(DEFAULT_SETTINGS);
    expect(seen).toHaveBeenCalledTimes(4);
  });
  it('keeps imported tokens when the settings are reset', async () => {
    const store = createSettingsStore(memory());
    const tokens = { colors: { a: '#ffffff' }, spacing: {}, radii: {}, fontSizes: {} };
    store.setTokens(tokens);
    store.setThreshold('maxFontFamilies', 5);
    store.reset();
    expect(store.getState().tokens).toEqual(tokens);
    expect(store.getState().thresholds).toEqual({});
    expect(isDefault(store.getState())).toBe(true);
    store.setTokens(null);
    expect(store.getState()).toEqual(DEFAULT_SETTINGS);
  });
  it('keeps the defaults when nothing is saved or storage fails', async () => {
    const empty = createSettingsStore(memory());
    await empty.load();
    expect(empty.getState()).toEqual(DEFAULT_SETTINGS);
    const broken = createSettingsStore({ get: async () => { throw new Error('no'); }, set: async () => { throw new Error('no'); } });
    await broken.load();
    broken.setThreshold('maxFontFamilies', 5); // must not throw
    expect(broken.getState().thresholds.maxFontFamilies).toBe(5);
    expect(createSettingsStore(null).getState()).toEqual(DEFAULT_SETTINGS);
  });
});
