// Stylesheet index (PLAN §8.2, tier 2): reads the page's own CSS object model (stylesheets and adoptedStyleSheets) to tell
// whether an element's color is a plain literal in a stylesheet or something else. Read-only: nothing is written to the page.
//
// The cascade is approximated on purpose, and anything that cannot be decided for certain is left out, never guessed:
// order by !important, then @layer order, then specificity, then source order; @media and @supports are evaluated; rules inside
// @container or @scope, nested style rules, inline styles and cross-origin sheets we cannot read make a property "unknown".
// Finally, a winner's literal must equal the element's computed color, or it is dropped.
import type { ProvenanceProp, StylesheetMeta } from '../types/snapshot';
import { bucketKey, colorLiteralToHex, compareSpecificity, firstColorIn, specificity, splitSelectorList, type Specificity } from '../utils/css-cascade';

const FAMILIES: ReadonlyArray<{ prop: ProvenanceProp; names: readonly string[] }> = [
  { prop: 'color', names: ['color'] },
  { prop: 'background-color', names: ['background-color', 'background'] },
  { prop: 'border-color', names: ['border-color', 'border'] },
];
/** Every property that can set one of the families; an inline style with any of them leaves that family undecided. */
const INLINE_NAMES: Record<ProvenanceProp, readonly string[]> = {
  color: ['color'],
  'background-color': ['background-color', 'background'],
  'border-color': ['border-color', 'border', 'border-top-color', 'border-right-color', 'border-bottom-color', 'border-left-color', 'border-top', 'border-right', 'border-bottom', 'border-left'],
};

/** A page with more style rules than this is not indexed: the answer would come too late to be worth it. */
const MAX_RULES = 40_000;
const MAX_COLOR_VARS = 200;
const MAX_NESTING = 12;
const ROOT_SELECTORS = new Set([':root', 'html', 'body', ':host', '*']);

interface Decl {
  value: string;
  important: boolean;
}

interface Entry {
  selector: string;
  spec: Specificity;
  order: number;
  layer: string | null;
  /** Inside @container or @scope: it may or may not apply, and we cannot tell. */
  uncertain: boolean;
  decls: Partial<Record<ProvenanceProp, Decl>>;
}

interface Walk {
  order: number;
  entries: number;
  layerRank: Map<string, number>;
  anonymous: number;
  unreadable: number;
  truncated: boolean;
  /** Families some rule declares through nesting we cannot place: unknown for every element. */
  blind: Set<ProvenanceProp>;
  declared: Set<ProvenanceProp>;
  colorVars: Record<string, string>;
}

const kindOf = (rule: CSSRule): string => (Object.getPrototypeOf(rule) as { constructor?: { name?: string } } | null)?.constructor?.name ?? '';

function declsOf(style: CSSStyleDeclaration): Partial<Record<ProvenanceProp, Decl>> {
  const out: Partial<Record<ProvenanceProp, Decl>> = {};
  for (const { prop, names } of FAMILIES) {
    for (const name of names) {
      const value = style.getPropertyValue(name).trim();
      if (value) {
        out[prop] = { value, important: style.getPropertyPriority(name) === 'important' };
        break; // the longhand wins over the shorthand when both read back
      }
    }
  }
  return out;
}

function nestedDeclares(rule: CSSRule, depth = 0): Set<ProvenanceProp> {
  const found = new Set<ProvenanceProp>();
  const nested = (rule as CSSStyleRule).cssRules;
  if (!nested || depth > MAX_NESTING) return found;
  for (const child of Array.from(nested)) {
    const style = (child as CSSStyleRule).style;
    if (style) for (const p of Object.keys(declsOf(style)) as ProvenanceProp[]) found.add(p);
    for (const p of nestedDeclares(child, depth + 1)) found.add(p);
  }
  return found;
}

function registerLayer(walk: Walk, name: string): void {
  if (!walk.layerRank.has(name)) walk.layerRank.set(name, walk.layerRank.size);
}

class Index {
  readonly buckets = new Map<string, Entry[]>();
  private readonly walk: Walk = { order: 0, entries: 0, layerRank: new Map(), anonymous: 0, unreadable: 0, truncated: false, blind: new Set(), declared: new Set(), colorVars: {} };

  constructor(private readonly win: Window, sheets: readonly CSSStyleSheet[]) {
    for (const sheet of sheets) this.sheet(sheet, null, false, 0);
  }

  get stats(): StylesheetMeta {
    return { rules: this.walk.entries, unreadableSheets: this.walk.unreadable, colorVars: this.walk.colorVars };
  }
  get usable(): boolean {
    return !this.walk.truncated;
  }
  isBlind(prop: ProvenanceProp): boolean {
    return this.walk.blind.has(prop);
  }
  /** Whether any indexed rule declares this family at all; if none does, no element can have a literal for it. */
  declares(prop: ProvenanceProp): boolean {
    return this.walk.declared.has(prop);
  }
  layerScore(entry: Entry, important: boolean): number {
    if (entry.layer === null) return important ? Number.NEGATIVE_INFINITY : Number.POSITIVE_INFINITY;
    const rank = this.walk.layerRank.get(entry.layer) ?? 0;
    return important ? -rank : rank; // for !important the earlier layer wins
  }

  private mediaMatches(text: string): boolean {
    try {
      return text.trim() === '' || this.win.matchMedia(text).matches;
    } catch {
      return false;
    }
  }

  private supports(condition: string): boolean {
    try {
      return (this.win as Window & { CSS: typeof CSS }).CSS.supports(condition);
    } catch {
      return false;
    }
  }

  private sheet(sheet: CSSStyleSheet, layer: string | null, uncertain: boolean, depth: number): void {
    if (sheet.disabled || depth > MAX_NESTING) return;
    if (sheet.media?.mediaText && !this.mediaMatches(sheet.media.mediaText)) return;
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      this.walk.unreadable++; // cross-origin without CORS: its rules are unknown to us
      return;
    }
    this.rules(rules, layer, uncertain, depth);
  }

  private rules(list: CSSRuleList, layer: string | null, uncertain: boolean, depth: number): void {
    if (depth > MAX_NESTING) return;
    for (const rule of Array.from(list)) {
      if (this.walk.truncated) return;
      switch (kindOf(rule)) {
        case 'CSSStyleRule':
          this.styleRule(rule as CSSStyleRule, layer, uncertain);
          break;
        case 'CSSMediaRule': {
          const m = rule as CSSMediaRule;
          if (this.mediaMatches(m.media.mediaText)) this.rules(m.cssRules, layer, uncertain, depth + 1);
          break;
        }
        case 'CSSSupportsRule': {
          const s = rule as CSSSupportsRule;
          if (this.supports(s.conditionText)) this.rules(s.cssRules, layer, uncertain, depth + 1);
          break;
        }
        case 'CSSLayerBlockRule': {
          const l = rule as CSSGroupingRule & { name: string };
          const name = l.name ? (layer ? `${layer}.${l.name}` : l.name) : `${layer ?? ''}#anonymous${++this.walk.anonymous}`;
          registerLayer(this.walk, name);
          this.rules(l.cssRules, name, uncertain, depth + 1);
          break;
        }
        case 'CSSLayerStatementRule':
          for (const n of (rule as unknown as { nameList: string[] }).nameList) registerLayer(this.walk, layer ? `${layer}.${n}` : n);
          break;
        case 'CSSImportRule': {
          const imp = rule as CSSImportRule & { layerName?: string | null };
          let name = layer;
          if (imp.layerName !== undefined && imp.layerName !== null) {
            name = imp.layerName === '' ? `${layer ?? ''}#anonymous${++this.walk.anonymous}` : layer ? `${layer}.${imp.layerName}` : imp.layerName;
            registerLayer(this.walk, name);
          }
          if (imp.styleSheet) this.sheet(imp.styleSheet, name, uncertain, depth + 1);
          break;
        }
        case 'CSSContainerRule':
        case 'CSSScopeRule':
          this.rules((rule as CSSGroupingRule).cssRules, layer, true, depth + 1); // applies only under a condition we cannot evaluate
          break;
        default:
          break; // @font-face, @keyframes, @property, @starting-style and the like never set an element's resting color
      }
    }
  }

  private styleRule(rule: CSSStyleRule, layer: string | null, uncertain: boolean): void {
    const nested = nestedDeclares(rule);
    for (const p of nested) this.walk.blind.add(p);
    const decls = declsOf(rule.style);
    const selectors = splitSelectorList(rule.selectorText);
    if (this.walk.entries >= MAX_RULES) {
      this.walk.truncated = true;
      return;
    }
    this.collectColorVars(rule, selectors, uncertain);
    if (Object.keys(decls).length === 0) return;
    for (const p of Object.keys(decls) as ProvenanceProp[]) this.walk.declared.add(p);
    for (const selector of selectors) {
      const key = bucketKey(selector);
      if (!key) continue;
      const entry: Entry = { selector, spec: specificity(selector), order: this.walk.order++, layer, uncertain, decls };
      const id = `${key.kind}:${key.name}`;
      const bucket = this.buckets.get(id);
      if (bucket) bucket.push(entry);
      else this.buckets.set(id, [entry]);
      this.walk.entries++;
    }
  }

  /** The page's own color tokens: custom properties set on :root, html, body or :host. */
  private collectColorVars(rule: CSSStyleRule, selectors: readonly string[], uncertain: boolean): void {
    if (uncertain || !selectors.some((s) => ROOT_SELECTORS.has(s.trim().toLowerCase()))) return;
    const style = rule.style;
    for (let i = 0; i < style.length; i++) {
      const name = style[i]!;
      if (!name.startsWith('--')) continue;
      const hex = colorLiteralToHex(style.getPropertyValue(name));
      if (hex && (name in this.walk.colorVars || Object.keys(this.walk.colorVars).length < MAX_COLOR_VARS)) this.walk.colorVars[name] = hex;
    }
  }
}

/** The computed values the scanner has already read for the element: no further style reads are needed. */
export interface ComputedColors {
  color: string;
  backgroundColor: string;
  /** The shorthand: one color when all four sides agree, several when they do not (then the border is left undecided). */
  borderColor: string;
  borderWidth: string;
}

export interface StyleIndex {
  readonly stats: StylesheetMeta;
  /** The colors this element gets from a plain literal in a stylesheet, decided for certain. Empty when nothing is certain. */
  literalColors(el: Element, computed: ComputedColors): Partial<Record<ProvenanceProp, string>>;
}

const EMPTY: Partial<Record<ProvenanceProp, string>> = {};

// Computed colors repeat across thousands of elements, so each distinct string is parsed once.
const HEX_CACHE_LIMIT = 2048;
const hexCache = new Map<string, string | null>();
function hexOf(value: string): string | null {
  const hit = hexCache.get(value);
  if (hit !== undefined) return hit;
  const hex = colorLiteralToHex(value);
  if (hexCache.size >= HEX_CACHE_LIMIT) hexCache.clear();
  hexCache.set(value, hex);
  return hex;
}
const NO_BORDER = /^0(px)?( 0(px)?){0,3}$/;

function computedHex(prop: ProvenanceProp, c: ComputedColors): string | null {
  switch (prop) {
    case 'color': return hexOf(c.color);
    case 'background-color': return hexOf(c.backgroundColor);
    case 'border-color': return NO_BORDER.test(c.borderWidth) ? null : hexOf(c.borderColor);
  }
}

/** Only an element that has a style attribute can have an inline declaration, so everything else skips the probe. */
function hasInline(el: Element, prop: ProvenanceProp): boolean {
  if (!el.hasAttribute('style')) return false;
  const style = (el as HTMLElement).style;
  return !!style && INLINE_NAMES[prop].some((n) => style.getPropertyValue(n) !== '');
}

/** Index of one tree root (a document or a shadow root): its stylesheets plus adoptedStyleSheets. */
export function buildStyleIndex(root: Document | ShadowRoot, win: Window): StyleIndex {
  const sheets = [...Array.from(root.styleSheets), ...Array.from(root.adoptedStyleSheets ?? [])];
  const index = new Index(win, sheets);
  const stats = index.stats;

  /** The entries whose selector matches the element. Candidates come from the id, class, tag and universal buckets, then `matches` decides. */
  const matching = (el: Element): Entry[] => {
    const out: Entry[] = [];
    const take = (key: string) => {
      const bucket = index.buckets.get(key);
      if (!bucket) return;
      for (let i = 0; i < bucket.length; i++) {
        const e = bucket[i]!;
        try {
          if (el.matches(e.selector)) out.push(e);
        } catch {
          // a selector this browser cannot parse never applies
        }
      }
    };
    if (el.id) take(`id:${el.id}`);
    const classes = el.classList;
    for (let i = 0; i < classes.length; i++) take(`class:${classes[i]!}`);
    take(`tag:${el.localName}`);
    take('any:*');
    return out;
  };

  return {
    stats,
    literalColors(el, computed) {
      if (!index.usable) return EMPTY;
      let matched: Entry[] | null = null;
      const result: Partial<Record<ProvenanceProp, string>> = {};
      for (const { prop } of FAMILIES) {
        if (index.isBlind(prop) || !index.declares(prop)) continue;
        const actual = computedHex(prop, computed);
        if (!actual || hasInline(el, prop)) continue;
        matched ??= matching(el);
        let winner: Entry | null = null;
        let winnerImportant = false;
        let unsure = false;
        for (const e of matched) {
          const d = e.decls[prop];
          if (!d) continue;
          if (e.uncertain) {
            unsure = true;
            break;
          }
          const better =
            !winner ||
            (d.important !== winnerImportant
              ? d.important
              : index.layerScore(e, d.important) !== index.layerScore(winner, d.important)
                ? index.layerScore(e, d.important) > index.layerScore(winner, d.important)
                : compareSpecificity(e.spec, winner.spec) !== 0
                  ? compareSpecificity(e.spec, winner.spec) > 0
                  : e.order > winner.order);
          if (better) {
            winner = e;
            winnerImportant = d.important;
          }
        }
        if (unsure || !winner) continue; // undecidable, or inherited / default: nothing is declared for this element
        const literal = firstColorIn(winner.decls[prop]!.value);
        if (literal && literal === actual) result[prop] = literal; // a winner that disagrees with the computed value is not the winner
      }
      return result;
    },
  };
}
