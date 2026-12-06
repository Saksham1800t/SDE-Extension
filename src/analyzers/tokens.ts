// Token conformance by value match (PLAN §8.2, tier 3): compares what the page renders with the token set the person
// imported or adopted. It can only say a value is "not in your token set"; it cannot tell whether a variable was used, so
// it never claims a hardcoded value where a token exists (that needs tier 1 or 2). Pure: snapshots in, issues out.
import { differenceCiede2000, parse } from 'culori';
import type { AuditIssue, RuleCategory } from '../types/audit';
import type { RuleConfig } from '../types/config';
import type { ElementSnapshot } from '../types/snapshot';
import type { TokenSet } from '../types/tokens';
import { makeNativeIssue } from './native-issue';
import { parsePx, parsePxList, round } from './parse';
import { colorToHex } from './token-formats';

export const TOKEN_RULES = {
  color: 'token/off-token-color',
  spacing: 'token/off-token-spacing',
  radius: 'token/off-token-radius',
  fontSize: 'token/off-token-font-size',
} as const;

export interface TokenAnalysis {
  issues: AuditIssue[];
  /** Per category: how many token checks had something to compare on this page. */
  applicableChecks: Partial<Record<RuleCategory, number>>;
}

const TIER_NOTE = 'value-match: compared with your token set, not with the page styles that produced the value';
const MIN_SPACING_PX = 3;
const MAX_SPACING_PX = 160;
const FULL_RADIUS_PX = 100;
const MIN_ELEMENTS = 2;
const MAX_ISSUES = 6;

interface Use {
  elements: ElementSnapshot[];
  where: Set<string>;
}

function addUse(map: Map<string, Use>, key: string, e: ElementSnapshot, where: string): void {
  const use = map.get(key) ?? { elements: [], where: new Set<string>() };
  if (!use.elements.includes(e)) use.elements.push(e);
  use.where.add(where);
  map.set(key, use);
}

const byUse = (a: [string, Use], b: [string, Use]): number => b[1].elements.length - a[1].elements.length || a[0].localeCompare(b[0]);

// ---------- colors ----------

function colorIssues(visible: readonly ElementSnapshot[], tokens: TokenSet, cfg: RuleConfig): AuditIssue[] {
  const known = Object.entries(tokens.colors).flatMap(([name, hex]) => {
    const c = parse(hex);
    return c ? [{ name, hex, c }] : [];
  });
  if (known.length === 0) return [];
  const deltaE = differenceCiede2000();
  const nearestOf = new Map<string, { name: string; hex: string; de: number } | null>();
  const nearest = (hex: string) => {
    if (nearestOf.has(hex)) return nearestOf.get(hex)!;
    const c = parse(hex);
    let best: { name: string; hex: string; de: number } | null = null;
    if (c) for (const k of known) {
      const de = deltaE(c, k.c);
      if (!best || de < best.de) best = { name: k.name, hex: k.hex, de };
    }
    nearestOf.set(hex, best);
    return best;
  };

  const uses = new Map<string, Use>();
  for (const e of visible) {
    if (e.textLength > 0) {
      const h = colorToHex(e.styles.color);
      if (h) addUse(uses, h, e, 'text');
    }
    const bg = colorToHex(e.styles.backgroundColor);
    if (bg) addUse(uses, bg, e, 'background');
    if (Math.max(0, ...parsePxList(e.styles.borderWidth)) > 0) {
      const b = colorToHex(e.styles.borderColor);
      if (b) addUse(uses, b, e, 'border');
    }
  }

  return [...uses.entries()]
    .filter(([hex, u]) => u.elements.length >= MIN_ELEMENTS && (nearest(hex)?.de ?? 0) >= cfg.paletteMergeDeltaE)
    .sort(byUse)
    .slice(0, MAX_ISSUES)
    .map(([hex, u]) => {
      const near = nearest(hex)!;
      const where = [...u.where].sort().join(', ');
      return makeNativeIssue({
        ruleId: TOKEN_RULES.color, category: 'color-token', group: 'color', severity: 'info', confidence: 'likely',
        title: `${hex} is not in your color tokens`,
        explanation: `${u.elements.length} element${u.elements.length === 1 ? ' uses' : 's use'} ${hex} (${where}), which is not in your token set. The closest token is ${near.name} (${near.hex}), a difference of ${round(near.de, 1)} on a scale where about 2 is barely visible.`,
        evidence: { value: hex, usedFor: where, nearestToken: `${near.name} ${near.hex}`, difference: `${round(near.de, 1)}`, provenance: TIER_NOTE },
        elements: u.elements, currentValue: hex, expectedValue: `${near.name} (${near.hex}) or another color token`,
        fix: `Use the ${near.name} token (${near.hex}) if this is meant to be that color; if ${hex} is a deliberate new color, add it to your tokens first.`,
      }, cfg);
    });
}

// ---------- lengths ----------

function offTokenLengths(
  uses: Map<string, Use>, values: readonly number[], rule: string, category: RuleCategory, noun: string, cfg: RuleConfig,
): AuditIssue[] {
  const tol = cfg.lengthRoundTo + 1e-9;
  return [...uses.entries()]
    .filter(([key, u]) => u.elements.length >= MIN_ELEMENTS && !values.some((v) => Math.abs(v - Number(key)) <= tol))
    .sort(byUse)
    .slice(0, MAX_ISSUES)
    .map(([key, u]) => {
      const v = Number(key);
      const near = [...values].sort((a, b) => Math.abs(a - v) - Math.abs(b - v))[0]!;
      return makeNativeIssue({
        ruleId: rule, category, group: noun, severity: 'info', confidence: 'likely',
        title: `${round(v, 2)}px ${noun} is not in your tokens`,
        explanation: `${u.elements.length} element${u.elements.length === 1 ? ' uses' : 's use'} ${round(v, 2)}px for ${noun}, which is not in your token set. The closest token value is ${round(near, 2)}px.`,
        evidence: { value: `${round(v, 2)}px`, nearestToken: `${round(near, 2)}px`, provenance: TIER_NOTE },
        elements: u.elements, currentValue: `${round(v, 2)}px`, expectedValue: `${round(near, 2)}px or another ${noun} token`,
        fix: `Change ${round(v, 2)}px to the ${noun} token that is meant here (the closest is ${round(near, 2)}px), or add ${round(v, 2)}px to your tokens if it is deliberate.`,
      }, cfg);
    });
}

function spacingIssues(visible: readonly ElementSnapshot[], tokens: TokenSet, cfg: RuleConfig): AuditIssue[] {
  const values = Object.values(tokens.spacing);
  if (values.length === 0) return [];
  const uses = new Map<string, Use>();
  for (const e of visible) {
    const { padding, margin, gap } = e.styles;
    for (const v of [...parsePxList(padding), ...parsePxList(margin), ...parsePxList(gap)].map(Math.abs)) {
      if (v >= MIN_SPACING_PX && v <= MAX_SPACING_PX) addUse(uses, String(round(v, 2)), e, 'spacing');
    }
  }
  return offTokenLengths(uses, values, TOKEN_RULES.spacing, 'spacing-radius', 'spacing', cfg);
}

function radiusIssues(visible: readonly ElementSnapshot[], tokens: TokenSet, cfg: RuleConfig): AuditIssue[] {
  const values = Object.values(tokens.radii);
  if (values.length === 0) return [];
  const uses = new Map<string, Use>();
  for (const e of visible) {
    const first = parsePxList(e.styles.borderRadius)[0];
    if (first !== undefined && first > 0 && first < FULL_RADIUS_PX) addUse(uses, String(round(first, 2)), e, 'radius');
  }
  return offTokenLengths(uses, values, TOKEN_RULES.radius, 'spacing-radius', 'corner radius', cfg);
}

function fontSizeIssues(visible: readonly ElementSnapshot[], tokens: TokenSet, cfg: RuleConfig): AuditIssue[] {
  const values = Object.values(tokens.fontSizes);
  if (values.length === 0) return [];
  const uses = new Map<string, Use>();
  for (const e of visible) {
    const size = e.textLength > 0 ? parsePx(e.styles.fontSize) : null;
    if (size !== null && size > 0) addUse(uses, String(round(size, 2)), e, 'text');
  }
  return offTokenLengths(uses, values, TOKEN_RULES.fontSize, 'typography', 'font size', cfg);
}

export function analyzeTokens(elements: readonly ElementSnapshot[], cfg: RuleConfig): TokenAnalysis {
  const tokens = cfg.tokenSet;
  if (!tokens) return { issues: [], applicableChecks: {} };
  const visible = elements.filter((e) => e.visible);
  const applicableChecks: TokenAnalysis['applicableChecks'] = {};
  const has = (bag: Record<string, unknown>) => Object.keys(bag).length > 0;
  if (has(tokens.colors)) applicableChecks['color-token'] = 1;
  if (has(tokens.spacing) || has(tokens.radii)) applicableChecks['spacing-radius'] = (has(tokens.spacing) ? 1 : 0) + (has(tokens.radii) ? 1 : 0);
  if (has(tokens.fontSizes)) applicableChecks.typography = 1;
  return {
    issues: [...colorIssues(visible, tokens, cfg), ...spacingIssues(visible, tokens, cfg), ...radiusIssues(visible, tokens, cfg), ...fontSizeIssues(visible, tokens, cfg)],
    applicableChecks,
  };
}
