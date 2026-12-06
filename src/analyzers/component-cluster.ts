// Component detection, grouping and outlier ranking (PLAN §8.5). Buttons, inputs and selects only;
// cards and badges arrive in v0.2. Pure: ElementSnapshot[] in, clusters + issues out.
import { differenceCiede2000, formatHex, parse } from 'culori';
import type { AuditIssue, Confidence, ComponentCluster } from '../types/audit';
import type { RuleConfig } from '../types/config';
import type { ElementSnapshot } from '../types/snapshot';
import type { DiscoveredPatterns } from '../types/tokens';
import { parsePx, parsePxList, round, splitTopLevel } from './parse';

type ComponentType = 'button' | 'input' | 'select';
type Bucket = 'sm' | 'md' | 'lg';

const BUTTON_INPUT_TYPES = new Set(['button', 'submit', 'reset', 'image']);
const TEXT_INPUT_TYPES = new Set(['text', 'email', 'password', 'search', 'tel', 'url', 'number']);
// Items of a flex/grid container are blockified (inline-block computes to block), so block is accepted too.
const LINK_DISPLAYS = new Set(['inline-block', 'inline-flex', 'flex', 'block']);

/** Properties compared inside a cluster (PLAN §8.5). */
export const CLUSTER_PROPERTIES = ['border-radius', 'padding', 'font-size', 'font-weight', 'height', 'border-width'] as const;
export type ClusterProperty = (typeof CLUSTER_PROPERTIES)[number];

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

function buildCluster(clusterId: string, type: ComponentType, bucket: Bucket, confidence: Confidence, members: Member[], cfg: RuleConfig): ComponentCluster {
  const table = members.map((m) => Object.fromEntries(CLUSTER_PROPERTIES.map((p) => [p, propertyValue(m.el, p, cfg)])) as Record<ClusterProperty, string>);
  const spec: ComponentCluster['recommendedSpec'] = {};
  const eligible = members.length >= cfg.clusterMinMembers;
  const diffs: Array<Record<string, { actual: string; expected: string }>> = members.map(() => ({}));
  let deviations = 0;

  for (const prop of CLUSTER_PROPERTIES) {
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
    consistencyScore: round(100 * (1 - deviations / (members.length * CLUSTER_PROPERTIES.length)), 1),
    totalInstances: members.length,
    recommendedSpec: spec,
    outliers,
  };
}

export interface ComponentAnalysis {
  clusters: ComponentCluster[]; // worst (lowest consistencyScore) first
  issues: AuditIssue[];
  variants: Pick<DiscoveredPatterns['variants'], 'button' | 'input'>;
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

  // Variants are found per component type, then used as part of the group key.
  const variantOf = new Map<string, string>();
  const variantCount = { button: 0, input: 0 };
  for (const type of ['button', 'input', 'select'] as const) {
    const ofType = members.filter((m) => m.detected.type === type);
    const map = assignVariants(ofType.map((m) => m.el), cfg);
    for (const [id, v] of map) variantOf.set(id, v);
    if (type !== 'select') variantCount[type] = new Set(map.values()).size;
  }

  const groups = new Map<string, { type: ComponentType; bucket: Bucket; confidence: Confidence; members: Member[] }>();
  for (const m of members) {
    const bucket = bucketOf(m.el.rectDoc.height, cfg);
    const id = `${m.detected.type}:${m.detected.form}:${bucket}:${variantOf.get(m.el.id) ?? TRANSPARENT}${isIconOnly(m.el, m.detected.type) ? ICON_SUFFIX : ''}`;
    const g = groups.get(id);
    if (g) g.members.push(m);
    else groups.set(id, { type: m.detected.type, bucket, confidence: m.detected.confidence, members: [m] });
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
  'border-radius': 'corner radius', padding: 'padding', 'font-size': 'font size', 'font-weight': 'font weight', height: 'height', 'border-width': 'border width',
};
const TYPE_LABEL: Record<ComponentCluster['componentType'], string> = { button: 'button', input: 'input', select: 'select', card: 'card', badge: 'badge' };

/**
 * One issue per set of outlying elements. When the same elements differ in several properties (a pill-shaped
 * button that is also bolder and padded differently) that is one design variant, not several bugs, so it is one issue.
 */
export function clusterIssues(cluster: ComponentCluster, cfg: RuleConfig): AuditIssue[] {
  const kind = TYPE_LABEL[cluster.componentType];
  const groups = new Map<string, ClusterProperty[]>();
  for (const prop of CLUSTER_PROPERTIES) {
    const ids = cluster.outliers.filter((o) => o.diffs[prop]).map((o) => o.elementId);
    if (ids.length === 0) continue;
    const key = ids.join('|');
    groups.set(key, [...(groups.get(key) ?? []), prop]);
  }

  const issues: AuditIssue[] = [];
  const iconOnly = cluster.clusterId.endsWith(ICON_SUFFIX);
  const groupLabel = `${cluster.sizeBucket}-size ${iconOnly ? 'icon-only ' : ''}${kind}s (same type, background variant and kind)`;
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
      severity: 'warning' as const,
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
