// Component detection, grouping and outlier ranking (PLAN §8.5): buttons, inputs, selects, cards and badges.
// Pure: ElementSnapshot[] in, clusters + issues out.
import { differenceCiede2000, formatHex, parse } from 'culori';
import type { AuditIssue, Confidence, ComponentCluster } from '../types/audit';
import type { RuleConfig } from '../types/config';
import type { ElementSnapshot } from '../types/snapshot';
import type { DiscoveredPatterns } from '../types/tokens';
import { parsePx, parsePxList, round, splitTopLevel } from './parse';

type ComponentType = ComponentCluster['componentType'];
type Bucket = 'sm' | 'md' | 'lg';

const BUTTON_INPUT_TYPES = new Set(['button', 'submit', 'reset', 'image']);
const TEXT_INPUT_TYPES = new Set(['text', 'email', 'password', 'search', 'tel', 'url', 'number']);
// Items of a flex/grid container are blockified (inline-block computes to block), so block is accepted too.
const LINK_DISPLAYS = new Set(['inline-block', 'inline-flex', 'flex', 'block']);

/** Properties compared inside a cluster (PLAN §8.5). */
export const CLUSTER_PROPERTIES = ['border-radius', 'padding', 'font-size', 'font-weight', 'height', 'border-width'] as const;
/** Cards are also compared by shadow (shadow-or-border is how they are told apart); their height follows their content, so it is not compared. */
const CARD_PROPERTIES = ['border-radius', 'padding', 'border-width', 'box-shadow'] as const;
export type ClusterProperty = (typeof CLUSTER_PROPERTIES)[number] | (typeof CARD_PROPERTIES)[number];

/** The properties compared inside a group of this component type. */
export function propertiesOf(type: ComponentType): readonly ClusterProperty[] {
  return type === 'card' ? CARD_PROPERTIES : CLUSTER_PROPERTIES;
}

// ---------- value normalisation ----------

/** Expand a 1-4 value box shorthand to [top, right, bottom, left] (also valid for border-radius corners). */
function expandBox(tokens: readonly string[]): string[] {
  const [a = '0', b = a, c = a, d = b] = tokens;
  return tokens.length === 0 ? ['0', '0', '0', '0'] : [a, b, c, d];
}

function roundTo(n: number, step: number): number {
  return Math.round(n / step) * step;
}

function normalizeBox(value: string, step: number): string[] {
  const tokens = splitTopLevel(value).map((t) => {
    const px = parsePx(t);
    return px === null ? t : `${round(roundTo(px, step), 2)}px`;
  });
  return expandBox(tokens);
}

function compressBox(box: readonly string[]): string {
  const [t, r, b, l] = box as [string, string, string, string];
  if (t === r && r === b && b === l) return t;
  if (t === b && r === l) return `${t} ${r}`;
  return box.join(' ');
}

function propertyValue(el: ElementSnapshot, prop: ClusterProperty, cfg: RuleConfig): string {
  const step = cfg.lengthRoundTo;
  switch (prop) {
    case 'border-radius': return compressBox(normalizeBox(el.styles.borderRadius, step));
    case 'padding': return compressBox(normalizeBox(el.styles.padding, step));
    case 'border-width': return compressBox(normalizeBox(el.styles.borderWidth, step));
    case 'font-size': {
      const px = parsePx(el.styles.fontSize);
      return px === null ? el.styles.fontSize : `${round(roundTo(px, step), 2)}px`;
    }
    case 'font-weight': return String(Number.parseInt(el.styles.fontWeight, 10) || 400);
    case 'height': return `${round(roundTo(el.rectDoc.height, step), 2)}px`;
    case 'box-shadow': return el.styles.boxShadow || 'none';
  }
}

// ---------- detection ----------

type Form = string; // native tag name, 'aria' (custom role) or 'link' (styled <a>)

interface Detected {
  type: ComponentType;
  form: Form;
  confidence: Confidence;
}

function isStyledLink(el: ElementSnapshot, cfg: RuleConfig): boolean {
  if (!LINK_DISPLAYS.has(el.styles.display) || el.rectDoc.height > cfg.linkButtonMaxHeight) return false;
  const [t = 0, r = 0, b = 0, l = 0] = expandBox(parsePxList(el.styles.padding).map(String)).map(Number);
  const min = cfg.linkButtonMinPadding;
  if (!(t >= min && b >= min && r >= min && l >= min)) return false;
  const bg = parse(el.styles.backgroundColor);
  const hasBackground = !!bg && (bg.alpha ?? 1) >= 0.05;
  const hasBorder = Math.max(0, ...parsePxList(el.styles.borderWidth)) > 0;
  return hasBackground || hasBorder;
}

export function detectComponent(el: ElementSnapshot, cfg: RuleConfig): Detected | null {
  const tag = el.tagName;
  const inputType = el.inputType ?? 'text';
  if (tag === 'button' || (tag === 'input' && BUTTON_INPUT_TYPES.has(inputType))) return { type: 'button', form: tag, confidence: 'definite' };
  if (tag === 'select') return { type: 'select', form: 'select', confidence: 'definite' };
  if (tag === 'textarea' || (tag === 'input' && TEXT_INPUT_TYPES.has(inputType))) return { type: 'input', form: tag, confidence: 'definite' };
  if (tag === 'input') return null; // checkbox, radio, range, file, color, date...: different components
  switch (el.role) {
    case 'button': return { type: 'button', form: 'aria', confidence: 'definite' };
    case 'textbox': case 'searchbox': return { type: 'input', form: 'aria', confidence: 'definite' };
    case 'combobox': case 'listbox': return { type: 'select', form: 'aria', confidence: 'definite' };
  }
  if (tag === 'a' && el.role === 'link' && isStyledLink(el, cfg)) return { type: 'button', form: 'link', confidence: 'likely' };
  return null;
}

/** An icon-only button has no text of its own or is a (near) square: a different design from a labelled button, so they are compared apart. */
function isIconOnly(el: ElementSnapshot, type: ComponentType): boolean {
  if (type !== 'button' || el.hasText === undefined) return false;
  if (!el.hasText) return true;
  const { width, height } = el.rectDoc;
  return Math.max(width, height) / Math.min(width, height) <= ICON_SQUARE_RATIO; // a label hidden for screen readers still leaves a square icon button
}

// ---------- cards and badges (heuristic detection, PLAN §8.5) ----------

const NEVER_CARD_TAGS = new Set(['html', 'body', 'main', 'table', 'tr', 'td', 'th', 'thead', 'tbody', 'tfoot', 'svg', 'img', 'video', 'canvas']);

function hasBackground(el: ElementSnapshot): boolean {
  const c = parse(el.styles.backgroundColor);
  return !!c && (c.alpha ?? 1) >= 0.05;
}

const maxPx = (value: string): number => Math.max(0, ...parsePxList(value));

/** A box with (a shadow, or a border and rounded corners), padding on every side, content, and room to be a card. */
function isCardLike(el: ElementSnapshot, cfg: RuleConfig): boolean {
  if (NEVER_CARD_TAGS.has(el.tagName) || el.childCount < 2 || el.rectDoc.width < cfg.cardMinWidth) return false;
  const [t = 0, r = 0, b = 0, l = 0] = expandBox(parsePxList(el.styles.padding).map(String)).map(Number);
  if (Math.min(t, r, b, l) < cfg.cardMinPadding) return false;
  const shadow = el.styles.boxShadow !== 'none' && el.styles.boxShadow !== '';
  const bordered = maxPx(el.styles.borderWidth) > 0 && maxPx(el.styles.borderRadius) >= cfg.cardMinRadius;
  return shadow || bordered;
}

/** A small pill of short text on a background that differs from its parent's. */
function isBadgeLike(el: ElementSnapshot, parent: ElementSnapshot | undefined, cfg: RuleConfig): boolean {
  const { height } = el.rectDoc;
  if (height > cfg.badgeMaxHeight || el.textLength === 0 || el.textLength > cfg.badgeMaxText) return false;
  if (!hasBackground(el) || maxPx(el.styles.borderRadius) < height / 3) return false;
  return !parent || !hasBackground(parent) || backgroundKey(parent) !== backgroundKey(el);
}

const CONFIDENCE_RANK: Record<Confidence, number> = { definite: 0, likely: 1, heuristic: 2 };
const weakest = (a: Confidence, b: Confidence): Confidence => (CONFIDENCE_RANK[a] >= CONFIDENCE_RANK[b] ? a : b);

/** Cards and badges among elements that are not already a button or form control. They depend on context (parent, siblings), so this is apart from detectComponent. */
function detectContainers(elements: readonly ElementSnapshot[], taken: ReadonlySet<string>, cfg: RuleConfig): Map<string, Detected> {
  const byId = new Map(elements.map((e) => [e.id, e] as const));
  const candidates = elements.filter((e) => e.visible && e.rectDoc.width > 0 && e.rectDoc.height > 0 && !taken.has(e.id));
  const found = new Map<string, Detected>();

  const badges = new Set(candidates.filter((e) => isBadgeLike(e, e.parentId ? byId.get(e.parentId) : undefined, cfg)).map((e) => e.id));
  for (const id of badges) {
    const parentId = byId.get(id)?.parentId;
    if (parentId && badges.has(parentId)) continue; // a badge wrapped in a badge is one badge
    found.set(id, { type: 'badge', form: 'badge', confidence: 'heuristic' });
  }

  const cards = candidates.filter((e) => !found.has(e.id) && isCardLike(e, cfg));
  const siblingKey = (e: ElementSnapshot) => `${e.parentId ?? ''}|${e.structuralSignature}`;
  const siblings = new Map<string, number>();
  for (const c of cards) siblings.set(siblingKey(c), (siblings.get(siblingKey(c)) ?? 0) + 1);
  for (const c of cards) found.set(c.id, { type: 'card', form: 'card', confidence: (siblings.get(siblingKey(c)) ?? 0) >= cfg.cardSiblingBoost ? 'likely' : 'heuristic' });
  return found;
}

/** Cards are bucketed by width into thirds of the page's cards (equal widths stay together). */
function widthBuckets(cards: readonly ElementSnapshot[]): (width: number) => Bucket {
  const widths = cards.map((c) => c.rectDoc.width).sort((a, b) => a - b);
  const at = (q: number) => widths[Math.max(0, Math.ceil(widths.length * q) - 1)] ?? 0;
  const [first, second] = [at(1 / 3), at(2 / 3)];
  return (w) => (w <= first ? 'sm' : w <= second ? 'md' : 'lg');
}

function bucketOf(height: number, cfg: RuleConfig): Bucket {
  if (height < cfg.buttonSizeBuckets.smMax) return 'sm';
  if (height <= cfg.buttonSizeBuckets.mdMax) return 'md';
  return 'lg';
}

// ---------- variants ----------

const TRANSPARENT = 'transparent';
const ICON_SUFFIX = ':icon';
const ICON_SQUARE_RATIO = 1.1;

function backgroundKey(el: ElementSnapshot): string {
  const c = parse(el.styles.backgroundColor);
  if (!c || (c.alpha ?? 1) < 0.05) return TRANSPARENT;
  return formatHex(c) ?? TRANSPARENT;
}

/** Greedy clustering of background colors (most common first) so primary/secondary/ghost stay apart. */
function assignVariants(members: ElementSnapshot[], cfg: RuleConfig): Map<string, string> {
  const counts = new Map<string, number>();
  for (const m of members) counts.set(backgroundKey(m), (counts.get(backgroundKey(m)) ?? 0) + 1);
  const deltaE = differenceCiede2000();
  const reps: string[] = [];
  const repOf = new Map<string, string>();
  for (const [hex] of [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))) {
    if (hex === TRANSPARENT) {
      repOf.set(hex, TRANSPARENT);
      continue;
    }
    const color = parse(hex);
    const home = reps.find((r) => {
      const rc = parse(r);
      return color && rc && deltaE(color, rc) < cfg.variantColorDeltaE;
    });
    if (home) repOf.set(hex, home);
    else {
      reps.push(hex);
      repOf.set(hex, hex);
    }
  }
  return new Map(members.map((m) => [m.id, repOf.get(backgroundKey(m)) ?? TRANSPARENT] as const));
}

// ---------- clusters ----------

interface Member {
  el: ElementSnapshot;
  detected: Detected;
}

function modeOf(values: readonly string[]): { value: string; count: number } {
  const counts = new Map<string, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  let best = { value: values[0] ?? '', count: 0 };
  for (const [value, count] of [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (count > best.count) best = { value, count };
  }
  return best;
}

const MAX_CLUSTER_MEMBERS = 40;

/** Fields draw their own text; anything else must hold text itself and have no child element that might color it differently. */
const hasOwnText = (e: ElementSnapshot): boolean => e.tagName === 'input' || e.tagName === 'select' || e.tagName === 'textarea' || (e.childCount === 0 && (e.hasText ?? e.textLength > 0));

function buildCluster(clusterId: string, type: ComponentType, bucket: Bucket, confidence: Confidence, members: Member[], cfg: RuleConfig): ComponentCluster {
  const props = propertiesOf(type);
  const table = members.map((m) => Object.fromEntries(props.map((p) => [p, propertyValue(m.el, p, cfg)])) as Record<ClusterProperty, string>);
  const spec: ComponentCluster['recommendedSpec'] = {};
  const eligible = members.length >= cfg.clusterMinMembers;
  const diffs: Array<Record<string, { actual: string; expected: string }>> = members.map(() => ({}));
  let deviations = 0;

  for (const prop of props) {
    const mode = modeOf(table.map((row) => row[prop]));
    const share = mode.count / members.length;
    spec[prop] = { value: mode.value, share: round(share, 3) };
    if (!eligible || share < cfg.clusterModeShare) continue; // no trustworthy mode, so no outliers
    table.forEach((row, i) => {
      if (row[prop] !== mode.value) {
        diffs[i]![prop] = { actual: row[prop], expected: mode.value };
        deviations++;
      }
    });
  }

  const outliers = members
    .map((m, i) => ({ m, d: diffs[i]! }))
    .filter(({ d }) => Object.keys(d).length > 0)
    .map(({ m, d }) => ({ elementId: m.el.id, selector: m.el.selector, ...(m.el.sourceHint ? { sourceHint: m.el.sourceHint } : {}), diffs: d }));

  return {
    clusterId,
    componentType: type,
    detectionConfidence: confidence,
    sizeBucket: bucket,
    consistencyScore: round(100 * (1 - deviations / (members.length * props.length)), 1),
    totalInstances: members.length,
    recommendedSpec: spec,
    members: members.filter((m) => m.el.frameId === 0).slice(0, MAX_CLUSTER_MEMBERS).map((m) => ({ elementId: m.el.id, selector: m.el.selector, ownText: hasOwnText(m.el) })),
    outliers,
  };
}

export interface ComponentAnalysis {
  clusters: ComponentCluster[]; // worst (lowest consistencyScore) first
  issues: AuditIssue[];
  variants: DiscoveredPatterns['variants'];
  /** Clusters large enough to be checked for outliers; scoring uses this as the applicable-check count. */
  analyzedClusters: number;
}

export function clusterComponents(elements: readonly ElementSnapshot[], cfg: RuleConfig): ComponentAnalysis {
  const members: Member[] = [];
  for (const el of elements) {
    if (!el.visible || el.rectDoc.width <= 0 || el.rectDoc.height <= 0) continue;
    const detected = detectComponent(el, cfg);
    if (detected) members.push({ el, detected });
  }
  const containers = detectContainers(elements, new Set(members.map((m) => m.el.id)), cfg);
  for (const el of elements) {
    const detected = containers.get(el.id);
    if (detected) members.push({ el, detected });
  }
  const cardBucket = widthBuckets(members.filter((m) => m.detected.type === 'card').map((m) => m.el));

  // Variants are found per component type, then used as part of the group key.
  const variantOf = new Map<string, string>();
  const variantCount = { button: 0, input: 0, card: 0, badge: 0 };
  for (const type of ['button', 'input', 'select', 'card', 'badge'] as const) {
    const ofType = members.filter((m) => m.detected.type === type);
    const map = assignVariants(ofType.map((m) => m.el), cfg);
    for (const [id, v] of map) variantOf.set(id, v);
    if (type !== 'select') variantCount[type] = new Set(map.values()).size;
  }

  const groups = new Map<string, { type: ComponentType; bucket: Bucket; confidence: Confidence; members: Member[] }>();
  for (const m of members) {
    const bucket = m.detected.type === 'card' ? cardBucket(m.el.rectDoc.width) : m.detected.type === 'badge' ? 'sm' : bucketOf(m.el.rectDoc.height, cfg);
    const id = `${m.detected.type}:${m.detected.form}:${bucket}:${variantOf.get(m.el.id) ?? TRANSPARENT}${isIconOnly(m.el, m.detected.type) ? ICON_SUFFIX : ''}`;
    const g = groups.get(id);
    if (g) {
      g.members.push(m);
      g.confidence = weakest(g.confidence, m.detected.confidence);
    } else groups.set(id, { type: m.detected.type, bucket, confidence: m.detected.confidence, members: [m] });
  }

  const clusters = [...groups.entries()]
    .map(([id, g]) => buildCluster(id, g.type, g.bucket, g.confidence, g.members, cfg))
    .sort((a, b) => a.consistencyScore - b.consistencyScore || b.totalInstances - a.totalInstances || a.clusterId.localeCompare(b.clusterId));

  return {
    clusters,
    issues: clusters.flatMap((c) => clusterIssues(c, cfg)),
    variants: variantCount,
    analyzedClusters: clusters.filter((c) => c.totalInstances >= cfg.clusterMinMembers).length,
  };
}

// ---------- issues ----------

const PROP_LABEL: Record<ClusterProperty, string> = {
  'border-radius': 'corner radius', padding: 'padding', 'font-size': 'font size', 'font-weight': 'font weight', height: 'height', 'border-width': 'border width', 'box-shadow': 'shadow',
};
const TYPE_LABEL: Record<ComponentCluster['componentType'], string> = { button: 'button', input: 'input', select: 'select', card: 'card', badge: 'badge' };

/**
 * One issue per set of outlying elements. When the same elements differ in several properties (a pill-shaped
 * button that is also bolder and padded differently) that is one design variant, not several bugs, so it is one issue.
 */
export function clusterIssues(cluster: ComponentCluster, cfg: RuleConfig): AuditIssue[] {
  const kind = TYPE_LABEL[cluster.componentType];
  const groups = new Map<string, ClusterProperty[]>();
  for (const prop of propertiesOf(cluster.componentType)) {
    const ids = cluster.outliers.filter((o) => o.diffs[prop]).map((o) => o.elementId);
    if (ids.length === 0) continue;
    const key = ids.join('|');
    groups.set(key, [...(groups.get(key) ?? []), prop]);
  }

  const issues: AuditIssue[] = [];
  const iconOnly = cluster.clusterId.endsWith(ICON_SUFFIX);
  const sizeLabel = cluster.componentType === 'card' ? `${cluster.sizeBucket}-width` : `${cluster.sizeBucket}-size`;
  const groupLabel = `${sizeLabel} ${iconOnly ? 'icon-only ' : ''}${kind}s (same type, background variant and kind)`;
  // Cards and badges are found from their styles alone, so a difference is a hint to look, not a defect.
  const severity: AuditIssue['severity'] = cluster.componentType === 'card' || cluster.componentType === 'badge' ? 'info' : 'warning';
  // "definite" describes detecting the component; calling a deviation a bug is a judgement.
  const confidence: Confidence = cluster.detectionConfidence === 'definite' ? 'likely' : 'heuristic';

  for (const props of groups.values()) {
    const out = cluster.outliers.filter((o) => o.diffs[props[0]!]);
    const shown = out.slice(0, cfg.issueElementCap);
    const parts = props.map((prop) => {
      const spec = cluster.recommendedSpec[prop]!;
      const actuals = [...new Set(out.map((o) => o.diffs[prop]!.actual))];
      return { prop, spec, actuals };
    });
    const first = parts[0]!;
    const base = {
      source: 'native' as const,
      category: 'component-consistency' as const,
      severity,
      confidence,
      outcome: 'fail' as const,
      occurrenceCount: out.length,
      elementIds: shown.map((o) => o.elementId),
      selectors: shown.map((o) => o.selector),
    };
    if (parts.length === 1) {
      const { prop, spec, actuals } = first;
      issues.push({
        ...base,
        dedupeKey: `component/outlier-${prop}::${cluster.clusterId}::${spec.value}`,
        ruleId: `component/outlier-${prop}`,
        title: `${out.length} of ${cluster.totalInstances} similar ${kind}s have a different ${PROP_LABEL[prop]}`,
        explanation: `${Math.round(spec.share * 100)}% of these ${cluster.totalInstances} ${groupLabel} use ${PROP_LABEL[prop]} ${spec.value}. ${out.length === 1 ? 'One uses' : `${out.length} use`} ${actuals.join(', ')} instead, which makes the component look inconsistent.`,
        evidence: { property: prop, expected: spec.value, actual: actuals.join(', '), agreement: `${Math.round(spec.share * 100)}%`, members: String(cluster.totalInstances) },
        currentValue: actuals.join(', '),
        expectedValue: spec.value,
        fix: `Set ${prop} to ${spec.value} on the ${out.length} outlying ${kind}${out.length === 1 ? '' : 's'}. Prefer one shared ${kind} class or design token for ${prop} so they cannot drift.`,
      });
      continue;
    }
    const expected = parts.map((p) => `${p.prop} ${p.spec.value}`).join('; ');
    const actual = parts.map((p) => `${p.prop} ${p.actuals.join(', ')}`).join('; ');
    const agreement = Math.round(Math.min(...parts.map((p) => p.spec.share)) * 100);
    issues.push({
      ...base,
      dedupeKey: `component/outlier-multiple::${cluster.clusterId}::${props.join('+')}`,
      ruleId: 'component/outlier-multiple',
      title: `${out.length} of ${cluster.totalInstances} similar ${kind}s differ from the rest in ${parts.length} properties (${parts.map((p) => PROP_LABEL[p.prop]).join(', ')})`,
      explanation: `At least ${agreement}% of these ${cluster.totalInstances} ${groupLabel} share one style (${expected}). ${out.length === 1 ? 'One differs' : `${out.length} differ`} in all ${parts.length} properties (${actual}), which looks like a separate variant rather than ${parts.length} separate slips.`,
      evidence: { property: props.join(','), expected, actual, agreement: `${agreement}%`, members: String(cluster.totalInstances) },
      currentValue: actual,
      expectedValue: expected,
      fix: `If the ${out.length} outlying ${kind}${out.length === 1 ? '' : 's'} should match the rest, apply ${expected}. If they are a deliberate variant, give them their own shared class or design token so they stay together.`,
    });
  }
  return issues;
}
