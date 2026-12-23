// User settings: which rules are switched off and a few thresholds. Pure: no storage, no DOM. The panel keeps them in
// chrome.storage.local and turns them into a RuleConfig for the analyzers, so changing one re-scores the scan already taken.
import type { RuleConfig, ScoringConfig } from '../types/config';
import { DEFAULT_RULE_CONFIG, DEFAULT_SCORING_CONFIG } from '../types/config';
import { DEBOUNCE_MAX_MS, DEBOUNCE_MIN_MS } from '../types/live';
import type { TokenSet } from '../types/tokens';
import { sanitizeTokenSet } from './token-formats';

export type ThresholdKey = 'maxFontFamilies' | 'minBodyLineHeight' | 'clusterModeShare' | 'clusterMinMembers';

/** The score caps a person can change (PLAN §12): what the score cannot go above while critical accessibility or layout issues are found. */
export type CapKey = 'accessibilityOne' | 'accessibilityMany' | 'layoutOne' | 'layoutMany';

export interface Settings {
  version: 1;
  /** Every rule id that is switched off, defaults included. */
  mutedRules: string[];
  thresholds: Partial<Record<ThresholdKey, number>>;
  /** Cap values that differ from the defaults. Absent: the defaults. */
  caps?: Partial<Record<CapKey, number>>;
  /** The caps are switched off altogether. Absent: they apply. */
  capsOff?: true;
  /** The report is updated only by rescanning. Absent: it follows the page. */
  manualOnly?: true;
  /** How long the page has to be quiet before it is read again, when it differs from the default. */
  debounceMs?: number;
  /** Design tokens the person imported or adopted; the page is compared with them (PLAN §8.2 tier 3). */
  tokens: TokenSet | null;
}

export interface ThresholdSpec {
  key: ThresholdKey;
  label: string;
  hint: string;
  min: number;
  max: number;
  step: number;
}

export const THRESHOLDS: readonly ThresholdSpec[] = [
  { key: 'maxFontFamilies', label: 'Font families allowed', hint: 'More text font families than this is reported.', min: 1, max: 8, step: 1 },
  { key: 'minBodyLineHeight', label: 'Smallest body line-height', hint: 'Paragraphs with tighter lines than this are reported.', min: 1, max: 2, step: 0.05 },
  { key: 'clusterModeShare', label: 'How alike a group must be', hint: 'Share of a button or input group that must agree on a style before the rest count as outliers.', min: 0.5, max: 1, step: 0.05 },
  { key: 'clusterMinMembers', label: 'Smallest group to compare', hint: 'Buttons and inputs are only compared in groups at least this large.', min: 2, max: 12, step: 1 },
];

export interface CapSpec {
  key: CapKey;
  label: string;
  hint: string;
}

/** Whole numbers from 0 to 100. */
export const CAP_MIN = 0;
export const CAP_MAX = 100;

export const CAPS: readonly CapSpec[] = [
  { key: 'accessibilityOne', label: 'One critical accessibility issue', hint: 'The score cannot be higher than this while the page has one.' },
  { key: 'accessibilityMany', label: 'Two or more critical accessibility issues', hint: 'The lower this, the harder a page with several is marked.' },
  { key: 'layoutOne', label: 'One critical layout issue', hint: 'The score cannot be higher than this while the page has one.' },
  { key: 'layoutMany', label: 'Two or more critical layout issues', hint: 'The lower this, the harder a page with several is marked.' },
];

const CAP_DEFAULTS: Record<CapKey, number> = {
  accessibilityOne: DEFAULT_SCORING_CONFIG.criticalCaps.accessibility.one,
  accessibilityMany: DEFAULT_SCORING_CONFIG.criticalCaps.accessibility.many,
  layoutOne: DEFAULT_SCORING_CONFIG.criticalCaps.layout.one,
  layoutMany: DEFAULT_SCORING_CONFIG.criticalCaps.layout.many,
};

export const capDefault = (key: CapKey): number => CAP_DEFAULTS[key];

const clampDebounce = (ms: number): number => Math.min(DEBOUNCE_MAX_MS, Math.max(DEBOUNCE_MIN_MS, Math.round(ms)));

export function withLiveUpdates(settings: Settings, enabled: boolean): Settings {
  const next = { ...settings };
  delete next.manualOnly;
  return enabled ? next : { ...next, manualOnly: true };
}

export function withDebounce(settings: Settings, ms: number): Settings {
  if (!Number.isFinite(ms)) return settings;
  const value = clampDebounce(ms);
  const next = { ...settings };
  delete next.debounceMs;
  return value === DEFAULT_RULE_CONFIG.mutationDebounceMs ? next : { ...next, debounceMs: value };
}

export interface RuleInfo {
  id: string;
  label: string;
  group: string;
}

const STYLE_PROPS: Array<[string, string]> = [
  ['border-radius', 'corner radius'], ['padding', 'padding'], ['font-size', 'font size'], ['font-weight', 'font weight'], ['height', 'height'], ['border-width', 'border width'],
];

/** The built-in rules a user can switch off. Accessibility (axe-core) rules are added from the findings of the current scan. */
export const RULE_CATALOG: readonly RuleInfo[] = [
  { id: 'layout/horizontal-overflow', label: 'Page scrolls sideways', group: 'Layout' },
  { id: 'layout/clipped-text', label: 'Text is cut off without an ellipsis', group: 'Layout' },
  { id: 'layout/nested-scroll', label: 'Scrolling area inside a scrolling area', group: 'Layout' },
  { id: 'layout/fixed-obstruction', label: 'Fixed bar covers too much of a small screen', group: 'Layout' },
  { id: 'keyboard/role-not-focusable', label: 'A button-like element cannot be reached with Tab', group: 'Keyboard' },
  { id: 'keyboard/clickable-not-focusable', label: 'Something that looks clickable cannot be reached with Tab', group: 'Keyboard' },
  ...STYLE_PROPS.map(([p, l]): RuleInfo => ({ id: `component/outlier-${p}`, label: `A button or input has a different ${l}`, group: 'Components' })),
  { id: 'component/outlier-multiple', label: 'A button or input differs in several properties', group: 'Components' },
  { id: 'typography/too-many-font-families', label: 'Too many font families', group: 'Typography' },
  { id: 'typography/tight-line-height', label: 'Body text lines packed too tightly', group: 'Typography' },
  { id: 'typography/off-scale-font-size', label: "Font size does not fit the page's type scale", group: 'Typography' },
  { id: 'spacing/off-grid-value', label: "Spacing is off the page's grid", group: 'Spacing and radius' },
  { id: 'radius/off-scale', label: 'A corner radius is rarely used', group: 'Spacing and radius' },
  { id: 'token/off-token-color', label: 'A color is not in your tokens', group: 'Design tokens' },
  { id: 'token/hardcoded-color', label: 'A color is hardcoded where a token has that value', group: 'Design tokens' },
  { id: 'token/off-token-spacing', label: 'A spacing value is not in your tokens', group: 'Design tokens' },
  { id: 'token/off-token-radius', label: 'A corner radius is not in your tokens', group: 'Design tokens' },
  { id: 'token/off-token-font-size', label: 'A font size is not in your tokens', group: 'Design tokens' },
];

export const DEFAULT_SETTINGS: Settings = { version: 1, mutedRules: [...DEFAULT_RULE_CONFIG.mutedRules], thresholds: {}, tokens: null };

function clamp(spec: ThresholdSpec, value: number): number {
  const stepped = Math.round(value / spec.step) * spec.step;
  return Math.min(spec.max, Math.max(spec.min, Number(stepped.toFixed(4))));
}

/** Turns anything read from storage into valid settings; unknown or broken parts fall back to the defaults. */
export function sanitizeSettings(raw: unknown): Settings {
  if (typeof raw !== 'object' || raw === null) return { ...DEFAULT_SETTINGS, mutedRules: [...DEFAULT_SETTINGS.mutedRules] };
  const r = raw as { mutedRules?: unknown; thresholds?: unknown; tokens?: unknown; caps?: unknown; capsOff?: unknown; manualOnly?: unknown; debounceMs?: unknown };
  const muted = Array.isArray(r.mutedRules) ? [...new Set(r.mutedRules.filter((x): x is string => typeof x === 'string' && x.length > 0 && x.length < 200))] : [...DEFAULT_SETTINGS.mutedRules];
  const thresholds: Settings['thresholds'] = {};
  if (typeof r.thresholds === 'object' && r.thresholds !== null) {
    const t = r.thresholds as Record<string, unknown>;
    for (const spec of THRESHOLDS) {
      const v = t[spec.key];
      if (typeof v === 'number' && Number.isFinite(v)) thresholds[spec.key] = clamp(spec, v);
    }
  }
  const caps: NonNullable<Settings['caps']> = {};
  if (typeof r.caps === 'object' && r.caps !== null) {
    const c = r.caps as Record<string, unknown>;
    for (const spec of CAPS) {
      const v = c[spec.key];
      if (typeof v === 'number' && Number.isFinite(v)) {
        const next = Math.min(CAP_MAX, Math.max(CAP_MIN, Math.round(v)));
        if (next !== CAP_DEFAULTS[spec.key]) caps[spec.key] = next;
      }
    }
  }
  return {
    version: 1,
    mutedRules: muted,
    thresholds,
    ...(Object.keys(caps).length > 0 ? { caps } : {}),
    ...(r.capsOff === true ? { capsOff: true as const } : {}),
    ...(r.manualOnly === true ? { manualOnly: true as const } : {}),
    ...(typeof r.debounceMs === 'number' && Number.isFinite(r.debounceMs) && clampDebounce(r.debounceMs) !== DEFAULT_RULE_CONFIG.mutationDebounceMs ? { debounceMs: clampDebounce(r.debounceMs) } : {}),
    tokens: sanitizeTokenSet(r.tokens),
  };
}

export function resolveConfig(settings: Settings): RuleConfig {
  const debounce = settings.debounceMs === undefined ? {} : { mutationDebounceMs: settings.debounceMs };
  return { ...DEFAULT_RULE_CONFIG, ...settings.thresholds, ...debounce, mutedRules: [...settings.mutedRules], tokenSet: settings.tokens };
}

/** The scoring rules with the person's caps in place. A cap for two or more issues is never above the cap for one. */
export function resolveScoring(settings: Settings): ScoringConfig {
  const v = (key: CapKey) => settings.caps?.[key] ?? CAP_DEFAULTS[key];
  return {
    ...DEFAULT_SCORING_CONFIG,
    criticalCaps: {
      enabled: settings.capsOff !== true,
      accessibility: { one: v('accessibilityOne'), many: Math.min(v('accessibilityMany'), v('accessibilityOne')) },
      layout: { one: v('layoutOne'), many: Math.min(v('layoutMany'), v('layoutOne')) },
    },
  };
}

export function withCapsEnabled(settings: Settings, enabled: boolean): Settings {
  const next = { ...settings };
  delete next.capsOff;
  return enabled ? next : { ...next, capsOff: true };
}

export function withCap(settings: Settings, key: CapKey, value: number): Settings {
  if (!CAPS.some((c) => c.key === key) || !Number.isFinite(value)) return settings;
  const next = Math.min(CAP_MAX, Math.max(CAP_MIN, Math.round(value)));
  const caps = { ...settings.caps };
  if (next === CAP_DEFAULTS[key]) delete caps[key]; // back at the default: nothing to remember
  else caps[key] = next;
  const next2 = { ...settings };
  delete next2.caps;
  return Object.keys(caps).length > 0 ? { ...next2, caps } : next2;
}

export function withRuleEnabled(settings: Settings, ruleId: string, enabled: boolean): Settings {
  const rest = settings.mutedRules.filter((id) => id !== ruleId);
  return { ...settings, mutedRules: enabled ? rest : [...rest, ruleId] };
}

export function withThreshold(settings: Settings, key: ThresholdKey, value: number): Settings {
  const spec = THRESHOLDS.find((t) => t.key === key);
  if (!spec || !Number.isFinite(value)) return settings;
  const next = clamp(spec, value);
  const thresholds = { ...settings.thresholds };
  if (next === DEFAULT_RULE_CONFIG[key]) delete thresholds[key]; // back at the default: nothing to remember
  else thresholds[key] = next;
  return { ...settings, thresholds };
}

export function withTokens(settings: Settings, tokens: TokenSet | null): Settings {
  return { ...settings, tokens };
}

export function isDefault(settings: Settings): boolean {
  const a = [...settings.mutedRules].sort().join('|');
  const b = [...DEFAULT_SETTINGS.mutedRules].sort().join('|');
  return a === b && Object.keys(settings.thresholds).length === 0 && !settings.caps && settings.capsOff !== true && settings.manualOnly !== true && settings.debounceMs === undefined; // tokens are the person's own data, not a setting to reset
}
