// Baselines and the regression diff (PLAN §14, v0.5). Pure: reports and saved baselines in, a comparison out.
// A baseline keeps a summary of a finished scan (scores, rule ids, titles, counts), never selectors, element ids or page text.
import type { AuditIssue, AuditReport, Confidence, RuleCategory, Severity } from '../types/audit';
import { RULE_CATEGORIES } from '../types/audit';
import type { Baseline, StoredCluster, StoredIssue } from '../types/baseline';

export const MAX_BASELINES = 20;
export const MAX_STORED_ISSUES = 500;
const MAX_TITLE = 200;
const MAX_NAME = 60;
const MAX_PATTERN = 300;
/** A component group counts as drifting when its consistency score moves by at least this many points. */
export const CLUSTER_DRIFT_POINTS = 5;

const SEVERITIES: readonly Severity[] = ['critical', 'warning', 'info'];
const CONFIDENCES: readonly Confidence[] = ['definite', 'likely', 'heuristic'];
const LABELS = ['mobile', 'tablet', 'desktop', 'custom', 'any'] as const;
const COMPONENT_TYPES = ['button', 'input', 'select', 'card', 'badge'] as const;
const SEVERITY_RANK: Record<Severity, number> = { info: 0, warning: 1, critical: 2 };

/** The page without query, fragment or a trailing slash (except for the site root). */
export function pageKey(url: string): string {
  const bare = url.split('#')[0]!.split('?')[0]!;
  return bare.length > 1 && bare.endsWith('/') && !/^[a-z][a-z0-9+.-]*:\/\/[^/]*\/$/i.test(bare) ? bare.slice(0, -1) : bare;
}

/** Whether a baseline's pattern covers a page. `*` stands for any run of characters; everything else must match exactly. */
export function matchesPattern(pattern: string, url: string): boolean {
  const re = pattern.split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*');
  return new RegExp(`^${re}$`).test(pageKey(url));
}

const failing = (r: AuditReport): AuditIssue[] => [...r.criticalIssues, ...r.issues];

export function baselineOf(report: AuditReport, name: string, id: string, now: number): Baseline {
  const categoryScores: Baseline['categoryScores'] = {};
  for (const c of RULE_CATEGORIES) categoryScores[c] = report.categoryScores[c]?.score ?? null;
  return {
    id,
    name: name.trim().slice(0, MAX_NAME) || 'Baseline',
    urlPattern: pageKey(report.url).slice(0, MAX_PATTERN),
    viewportLabel: report.viewport.label,
    schemaVersion: report.schemaVersion,
    createdAt: now,
    score: report.score,
    categoryScores,
    issues: failing(report)
      .slice(0, MAX_STORED_ISSUES)
      .map((i): StoredIssue => ({ dedupeKey: i.dedupeKey, ruleId: i.ruleId, severity: i.severity, confidence: i.confidence, title: i.title.slice(0, MAX_TITLE), occurrences: i.occurrenceCount })),
    clusters: report.clusters.map((c): StoredCluster => ({ clusterId: c.clusterId, componentType: c.componentType, consistencyScore: c.consistencyScore, totalInstances: c.totalInstances })),
  };
}

/** The saved baselines that apply to this page and viewport, newest first. */
export function baselinesFor(all: readonly Baseline[], report: Pick<AuditReport, 'url' | 'viewport'>): Baseline[] {
  return all.filter((b) => (b.viewportLabel === 'any' || b.viewportLabel === report.viewport.label) && matchesPattern(b.urlPattern, report.url)).sort((a, b) => b.createdAt - a.createdAt);
}

/** Adds a baseline (newest first); the oldest fall off once there are more than MAX_BASELINES. */
export function withBaseline(all: readonly Baseline[], next: Baseline): Baseline[] {
  return [next, ...all.filter((b) => b.id !== next.id)].sort((a, b) => b.createdAt - a.createdAt).slice(0, MAX_BASELINES);
}

export interface BaselineEdit {
  name?: string;
  urlPattern?: string;
  /** `any`, or the screen size of the page being viewed. */
  viewportLabel?: Baseline['viewportLabel'];
}

/** Why a pattern cannot be used for the page it is being set from, or null when it can. */
export function patternProblem(pattern: string, pageUrl: string): string | null {
  const p = pattern.trim();
  if (!/^https?:\/\//i.test(p) || p.replace(/^https?:\/\//i, '').replace(/\*/g, '').length === 0) return 'Start with the page address, http:// or https://, and use * for any part that changes.';
  if (p.length > MAX_PATTERN) return `Keep it under ${MAX_PATTERN} characters.`;
  if (!matchesPattern(p, pageUrl)) return 'It must still match the page you are looking at, or this baseline would disappear from here.';
  return null;
}

/**
 * Renames a baseline and/or changes which pages and screen sizes it applies to. The pattern and the size are checked against the page
 * being viewed so the baseline cannot be edited out of sight. Nothing else about it changes: the saved summary stays as it was.
 * `viewport` is the screen size of the page being viewed; without it the screen size cannot be changed.
 */
export function editBaseline(all: readonly Baseline[], id: string, edit: BaselineEdit, pageUrl: string, viewport?: Baseline['viewportLabel']): { baselines: Baseline[]; error: null } | { baselines: null; error: string } {
  const current = all.find((b) => b.id === id);
  if (!current) return { baselines: null, error: 'That baseline is no longer saved.' };
  const name = edit.name === undefined ? current.name : edit.name.trim().slice(0, MAX_NAME);
  if (!name) return { baselines: null, error: 'Give it a name.' };
  const urlPattern = edit.urlPattern === undefined ? current.urlPattern : edit.urlPattern.trim();
  if (urlPattern !== current.urlPattern) {
    const problem = patternProblem(urlPattern, pageUrl);
    if (problem) return { baselines: null, error: problem };
  }
  const viewportLabel = edit.viewportLabel === undefined ? current.viewportLabel : edit.viewportLabel;
  if (viewportLabel !== current.viewportLabel) {
    if (!LABELS.includes(viewportLabel)) return { baselines: null, error: 'That is not a screen size.' };
    if (viewportLabel !== 'any' && viewportLabel !== viewport) return { baselines: null, error: 'It must still apply to the screen size you are looking at, or this baseline would disappear from here.' };
  }
  return { baselines: all.map((b) => (b.id === id ? { ...b, name, urlPattern, viewportLabel } : b)), error: null };
}

export const withoutBaseline = (all: readonly Baseline[], id: string): Baseline[] => all.filter((b) => b.id !== id);

// ---------- reading what storage hands back ----------

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === 'string';
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function readIssue(v: unknown): StoredIssue | null {
  if (!isRecord(v) || !isStr(v.dedupeKey) || !isStr(v.ruleId) || !isStr(v.title) || !isNum(v.occurrences)) return null;
  if (!SEVERITIES.includes(v.severity as Severity) || !CONFIDENCES.includes(v.confidence as Confidence)) return null;
  return { dedupeKey: v.dedupeKey, ruleId: v.ruleId, severity: v.severity as Severity, confidence: v.confidence as Confidence, title: v.title.slice(0, MAX_TITLE), occurrences: v.occurrences };
}

function readCluster(v: unknown): StoredCluster | null {
  if (!isRecord(v) || !isStr(v.clusterId) || !isNum(v.consistencyScore) || !isNum(v.totalInstances)) return null;
  if (!COMPONENT_TYPES.includes(v.componentType as StoredCluster['componentType'])) return null;
  return { clusterId: v.clusterId, componentType: v.componentType as StoredCluster['componentType'], consistencyScore: v.consistencyScore, totalInstances: v.totalInstances };
}

function readBaseline(v: unknown): Baseline | null {
  if (!isRecord(v) || !isStr(v.id) || !isStr(v.name) || !isStr(v.urlPattern) || !isNum(v.schemaVersion) || !isNum(v.createdAt) || !isNum(v.score)) return null;
  if (!LABELS.includes(v.viewportLabel as Baseline['viewportLabel']) || !Array.isArray(v.issues) || !Array.isArray(v.clusters) || !isRecord(v.categoryScores)) return null;
  const categoryScores: Baseline['categoryScores'] = {};
  for (const c of RULE_CATEGORIES) {
    const s = v.categoryScores[c];
    if (isNum(s) || s === null) categoryScores[c] = s;
  }
  return {
    id: v.id.slice(0, 80),
    name: v.name.slice(0, MAX_NAME),
    urlPattern: v.urlPattern.slice(0, MAX_PATTERN),
    viewportLabel: v.viewportLabel as Baseline['viewportLabel'],
    schemaVersion: v.schemaVersion,
    createdAt: v.createdAt,
    score: v.score,
    categoryScores,
    issues: v.issues.slice(0, MAX_STORED_ISSUES).map(readIssue).filter((i): i is StoredIssue => i !== null),
    clusters: v.clusters.slice(0, 200).map(readCluster).filter((c): c is StoredCluster => c !== null),
  };
}

/** Whatever storage holds, as a clean list: unreadable entries are dropped, nothing throws. */
export function sanitizeBaselines(raw: unknown): Baseline[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: Baseline[] = [];
  for (const item of raw) {
    const b = readBaseline(item);
    if (b && !seen.has(b.id)) {
      seen.add(b.id);
      out.push(b);
    }
  }
  return out.sort((a, b) => b.createdAt - a.createdAt).slice(0, MAX_BASELINES);
}

// ---------- the comparison ----------

export interface ChangedIssue {
  dedupeKey: string;
  ruleId: string;
  title: string;
  severity: { from: Severity; to: Severity };
  confidence: { from: Confidence; to: Confidence };
  /** The severity went up. */
  worse: boolean;
}

export interface CategoryDelta {
  category: RuleCategory;
  before: number;
  after: number;
  delta: number;
}

export interface ClusterDrift {
  clusterId: string;
  componentType: StoredCluster['componentType'];
  change: 'new' | 'gone' | 'worse' | 'better';
  before: number | null;
  after: number | null;
}

export interface RegressionDiff {
  /** Scoring was recalibrated since the baseline was saved: scores are not comparable, so no score or category deltas are given. */
  recalibrated: boolean;
  scoreDelta: number | null;
  categoryDeltas: CategoryDelta[];
  added: StoredIssue[];
  resolved: StoredIssue[];
  changed: ChangedIssue[];
  clusters: ClusterDrift[];
  /** New findings, a finding that got more severe, or a lower score. */
  regressed: boolean;
}

/** Nothing differs from the baseline. */
export const diffIsEmpty = (d: RegressionDiff): boolean => d.added.length + d.resolved.length + d.changed.length + d.clusters.length + d.categoryDeltas.length === 0 && !d.scoreDelta;

const toStored = (i: AuditIssue): StoredIssue => ({ dedupeKey: i.dedupeKey, ruleId: i.ruleId, severity: i.severity, confidence: i.confidence, title: i.title, occurrences: i.occurrenceCount });

/** Compares a finished scan with a baseline. Findings are matched by `dedupeKey`. */
export function diffReport(baseline: Baseline, report: AuditReport): RegressionDiff {
  const recalibrated = baseline.schemaVersion !== report.schemaVersion;
  const now = new Map(failing(report).map((i) => [i.dedupeKey, toStored(i)] as const));
  const before = new Map(baseline.issues.map((i) => [i.dedupeKey, i] as const));

  const added = [...now.values()].filter((i) => !before.has(i.dedupeKey));
  const resolved = baseline.issues.filter((i) => !now.has(i.dedupeKey));
  const changed: ChangedIssue[] = [];
  for (const [key, a] of before) {
    const b = now.get(key);
    if (!b || (a.severity === b.severity && a.confidence === b.confidence)) continue;
    changed.push({ dedupeKey: key, ruleId: b.ruleId, title: b.title, severity: { from: a.severity, to: b.severity }, confidence: { from: a.confidence, to: b.confidence }, worse: SEVERITY_RANK[b.severity] > SEVERITY_RANK[a.severity] });
  }

  const categoryDeltas: CategoryDelta[] = [];
  if (!recalibrated) {
    for (const category of RULE_CATEGORIES) {
      const from = baseline.categoryScores[category];
      const to = report.categoryScores[category]?.score ?? null;
      if (typeof from === 'number' && typeof to === 'number' && from !== to) categoryDeltas.push({ category, before: from, after: to, delta: to - from });
    }
  }

  const clusters: ClusterDrift[] = [];
  const oldClusters = new Map(baseline.clusters.map((c) => [c.clusterId, c] as const));
  const newClusters = new Map(report.clusters.map((c) => [c.clusterId, c] as const));
  for (const [id, c] of newClusters) {
    const o = oldClusters.get(id);
    if (!o) clusters.push({ clusterId: id, componentType: c.componentType, change: 'new', before: null, after: c.consistencyScore });
    else if (Math.abs(c.consistencyScore - o.consistencyScore) >= CLUSTER_DRIFT_POINTS) {
      clusters.push({ clusterId: id, componentType: c.componentType, change: c.consistencyScore < o.consistencyScore ? 'worse' : 'better', before: o.consistencyScore, after: c.consistencyScore });
    }
  }
  for (const [id, o] of oldClusters) if (!newClusters.has(id)) clusters.push({ clusterId: id, componentType: o.componentType, change: 'gone', before: o.consistencyScore, after: null });

  const scoreDelta = recalibrated ? null : report.score - baseline.score;
  return {
    recalibrated,
    scoreDelta,
    categoryDeltas,
    added,
    resolved,
    changed,
    clusters,
    regressed: added.length > 0 || changed.some((c) => c.worse) || (scoreDelta !== null && scoreDelta < 0),
  };
}
