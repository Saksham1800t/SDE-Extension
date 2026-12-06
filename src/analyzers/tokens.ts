// Token conformance (PLAN §8.2). Tier 3, value match: compares what the page renders with the token set the person imported
// or adopted, and can only say a value is "not in your token set". Tier 2, stylesheet index: when the page's own stylesheets say
// a color is a plain literal, and a token has exactly that value, it is hardcoded where a token exists. That claim is only made
// from tier 2 evidence, never from value matching. Pure: snapshots in, issues out.
import { differenceCiede2000, parse } from 'culori';
import type { AuditIssue, RuleCategory } from '../types/audit';
import type { RuleConfig } from '../types/config';
import type { ElementSnapshot, ProvenanceProp } from '../types/snapshot';
import type { TokenSet } from '../types/tokens';
import { makeNativeIssue } from './native-issue';
import { parsePx, parsePxList, round } from './parse';
import { colorToHex } from './token-formats';

export const TOKEN_RULES = {
  color: 'token/off-token-color',
  spacing: 'token/off-token-spacing',
  radius: 'token/off-token-radius',
  fontSize: 'token/off-token-font-size',
  hardcoded: 'token/hardcoded-color',
} as const;

export interface TokenAnalysis {
  issues: AuditIssue[];
  /** Per category: how many token checks had something to compare on this page. */
  applicableChecks: Partial<Record<RuleCategory, number>>;
}

const TIER_NOTE = 'value-match: compared with your token set, not with the page styles that produced the value';
const TIER2_NOTE = "stylesheet-index: read from the page's own stylesheets";
const PROP_WORD: Record<ProvenanceProp, string> = { color: 'text color', 'background-color': 'background', 'border-color': 'border' };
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

/** What the stylesheet index found on the page. */
export interface PageTokens {
  /** The index ran for at least one frame. */
  indexed: boolean;
  /** The page's own color custom properties (--name -> hex). */
  colorVars: Readonly<Record<string, string>>;
}

export const NO_PAGE_TOKENS: PageTokens = { indexed: false, colorVars: {} };

// ---------- hardcoded colors (tier 2) ----------

function hardcodedColorIssues(visible: readonly ElementSnapshot[], tokens: TokenSet | null, page: PageTokens, cfg: RuleConfig): AuditIssue[] {
  const byHex = new Map<string, { name: string; yours: boolean }>();
  for (const [name, hex] of Object.entries(tokens?.colors ?? {})) if (!byHex.has(hex)) byHex.set(hex, { name, yours: true });
  for (const [name, hex] of Object.entries(page.colorVars)) if (!byHex.has(hex)) byHex.set(hex, { name, yours: false });
  if (byHex.size === 0) return [];

  const uses = new Map<string, Use>();
  for (const e of visible) {
    if (!e.literalColors) continue;
    for (const [prop, hex] of Object.entries(e.literalColors) as Array<[ProvenanceProp, string]>) {
      if (byHex.has(hex)) addUse(uses, hex, e, PROP_WORD[prop]);
    }
  }
  return [...uses.entries()]
    .sort(byUse)
    .slice(0, MAX_ISSUES)
    .map(([hex, u]) => {
      const token = byHex.get(hex)!;
      const where = [...u.where].sort().join(', ');
      const ref = token.yours ? `the ${token.name} token` : `${token.name}`;
      const use = token.yours || !token.name.startsWith('--') ? `the ${token.name} token` : `var(${token.name})`;
      return makeNativeIssue({
        ruleId: TOKEN_RULES.hardcoded, category: 'color-token', group: 'hardcoded', severity: 'warning', confidence: 'likely',
        title: `${hex} is hardcoded where ${ref} exists`,
        explanation: `${u.elements.length} element${u.elements.length === 1 ? ' sets' : 's set'} ${hex} (${where}) as a plain value in a stylesheet, but ${ref} has exactly that value. If the color is meant to follow the design system, changing the token later will leave these behind.`,
        evidence: { value: hex, usedFor: where, token: token.name, tokenFrom: token.yours ? 'your token set' : "the page's own custom properties", provenance: TIER2_NOTE },
        elements: u.elements, currentValue: hex, expectedValue: use,
        fix: `Replace ${hex} with ${use} in the stylesheet rule that sets it.`,
      }, cfg);
    });
}

export function analyzeTokens(elements: readonly ElementSnapshot[], cfg: RuleConfig, page: PageTokens = NO_PAGE_TOKENS): TokenAnalysis {
  const tokens = cfg.tokenSet;
  const visible = elements.filter((e) => e.visible);
  const applicableChecks: TokenAnalysis['applicableChecks'] = {};
  const hasPageColors = Object.keys(page.colorVars).length > 0;
  const hardcoded = hardcodedColorIssues(visible, tokens, page, cfg);
  const hardcodedApplicable = page.indexed && (hasPageColors || Object.keys(tokens?.colors ?? {}).length > 0);
  if (!tokens) return { issues: hardcoded, applicableChecks: hardcodedApplicable ? { 'color-token': 1 } : {} };
  const has = (bag: Record<string, unknown>) => Object.keys(bag).length > 0;
  if (has(tokens.colors)) applicableChecks['color-token'] = 1;
  if (hardcodedApplicable) applicableChecks['color-token'] = (applicableChecks['color-token'] ?? 0) + 1;
  if (has(tokens.spacing) || has(tokens.radii)) applicableChecks['spacing-radius'] = (has(tokens.spacing) ? 1 : 0) + (has(tokens.radii) ? 1 : 0);
  if (has(tokens.fontSizes)) applicableChecks.typography = 1;
  return {
    issues: [...hardcoded, ...colorIssues(visible, tokens, cfg), ...spacingIssues(visible, tokens, cfg), ...radiusIssues(visible, tokens, cfg), ...fontSizeIssues(visible, tokens, cfg)],
    applicableChecks,
  };
}
