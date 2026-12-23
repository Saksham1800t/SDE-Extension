// The axe-core stage (PLAN §5.2, §8.3). Runs separately from the native scan, in subtree chunks with a
// yield between them, so the Health Report never waits for it. axe-core is loaded on demand, unmodified.
import type { AxeResults, NodeResult, Result, RunOptions } from 'axe-core';
import { PAGE_LEVEL_RULES, type AxeContrastData, type AxeImpact, type AxeMeta, type AxeNodeSlice, type AxeRuleSlice } from '../types/a11y';
import { yieldToMain } from '../utils/yield';
import { planChunks, planPhasedChunks, type ChunkPlan } from './axe-chunks';
import type { ElementRegistry } from './element-registry';

export { PAGE_LEVEL_RULES };

export const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'];

const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE']);

/** What the 'viewport' run tells the 'rest' run of the same viewport-first stage (PLAN §9.1a). */
export interface AxeSession {
  id: string;
  /** Unit roots and containers the viewport run already checked. */
  checked: WeakSet<Element>;
  /** Rules whose "this rule applied" marker was already sent. */
  passedSent: Set<string>;
  /** Per rule and result kind, the elements already reported: a safety net against a page that changed between the two runs. */
  reported: Map<string, WeakSet<Element>>;
  /** The viewport run did the whole page (a small page), so the rest run has nothing to do. */
  coversPage: boolean;
}

export function newAxeSession(id = ''): AxeSession {
  return { id, checked: new WeakSet(), passedSent: new Set(), reported: new Map(), coversPage: false };
}

/**
 * Starts loading axe-core without waiting for it. Called when a viewport scan starts, so the module is parsed and evaluated while the
 * native pass works and the accessibility request that follows it does not pay for the load (PLAN §9.1a). Loading is on demand, never at
 * page load; a failed load is reported by the accessibility run itself, which imports it again.
 */
export function preloadAxe(): void {
  void import('axe-core').catch(() => undefined);
}

export type AxePhase = 'all' | 'viewport' | 'rest';

export interface AxeRunOptions {
  /** Default 'all': the whole page in one stage. */
  phase?: AxePhase;
  session?: AxeSession;
  /** Is this unit root or container on screen? Asked once per unit, not per element. Needed for the 'viewport' phase. */
  isOnScreen?: (el: Element) => boolean;
  /** A viewport run on a page with at most this many elements does the whole page. */
  viewportFirstMinElements?: number;
  chunkSize: number;
  /** CSS selector list of excluded subtrees (see exclusions.ts); '' for none. */
  exclusionSelector: string;
  isExcluded: (el: Element) => boolean;
  registry: ElementRegistry<Element>;
  signal?: AbortSignal;
  onRules: (rules: AxeRuleSlice[]) => void | Promise<void>;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

function checkData(node: NodeResult): Record<string, unknown>[] {
  const all: unknown[] = [...node.any, ...node.all, ...node.none];
  return all.map((c) => (isRecord(c) ? c.data : undefined)).filter(isRecord);
}

function contrastOf(node: NodeResult): AxeContrastData | undefined {
  for (const d of checkData(node)) {
    const ratio = d.contrastRatio;
    const expected = typeof d.expectedContrastRatio === 'string' ? Number.parseFloat(d.expectedContrastRatio) : NaN;
    if (typeof ratio === 'number' && Number.isFinite(expected) && typeof d.fgColor === 'string' && typeof d.bgColor === 'string') {
      return {
        ratio, expected, fg: d.fgColor, bg: d.bgColor,
        fontSize: typeof d.fontSize === 'string' ? d.fontSize : '',
        fontWeight: typeof d.fontWeight === 'string' ? d.fontWeight : '',
      };
    }
  }
  return undefined;
}

function reasonOf(node: NodeResult): string | undefined {
  for (const d of checkData(node)) if (typeof d.messageKey === 'string') return d.messageKey;
  return undefined;
}

function impactOf(impact: unknown): AxeImpact {
  return impact === 'minor' || impact === 'moderate' || impact === 'serious' || impact === 'critical' ? impact : null;
}

/** Strip an axe result down to ids and numbers: no HTML, no messages, no page text. */
function toSlices(results: AxeResults, o: AxeRunOptions, passedSent: Set<string>, reported?: Map<string, WeakSet<Element>>): AxeRuleSlice[] {
  const out: AxeRuleSlice[] = [];
  const base = (r: Result, kind: AxeRuleSlice['kind'], nodes: AxeNodeSlice[]): AxeRuleSlice => ({
    ruleId: r.id, kind, impact: impactOf(r.impact), help: r.help, description: r.description, helpUrl: r.helpUrl, tags: r.tags, nodes,
  });
  const nodesOf = (r: Result, kind: AxeRuleSlice['kind']): AxeNodeSlice[] => {
    const nodes: AxeNodeSlice[] = [];
    const seen = reported ? (reported.get(`${r.id}|${kind}`) ?? reported.set(`${r.id}|${kind}`, new WeakSet()).get(`${r.id}|${kind}`)!) : null;
    for (const n of r.nodes) {
      const el = n.element;
      if (!el || o.isExcluded(el) || (o.exclusionSelector && el.closest(o.exclusionSelector))) continue;
      if (seen) {
        if (seen.has(el)) continue;
        seen.add(el);
      }
      const slice: AxeNodeSlice = { elementId: o.registry.getId(el) };
      const contrast = contrastOf(n);
      if (contrast) slice.contrast = contrast;
      const reason = reasonOf(n);
      if (reason) slice.reason = reason;
      nodes.push(slice);
    }
    return nodes;
  };
  for (const r of results.violations) out.push(base(r, 'violation', nodesOf(r, 'violation')));
  for (const r of results.incomplete) out.push(base(r, 'incomplete', nodesOf(r, 'incomplete')));
  for (const r of results.passes) {
    if (!passedSent.has(r.id)) {
      passedSent.add(r.id);
      out.push(base(r, 'pass', [])); // a pass only proves the rule applied
    }
  }
  return out.filter((s) => s.kind === 'pass' || s.nodes.length > 0);
}

function childrenOf(el: Element, isExcluded: (e: Element) => boolean): Element[] {
  const out: Element[] = [];
  for (const c of el.children) if (!SKIP_TAGS.has(c.tagName) && !isExcluded(c)) out.push(c);
  if (el.shadowRoot) for (const c of el.shadowRoot.children) if (!SKIP_TAGS.has(c.tagName) && !isExcluded(c)) out.push(c);
  return out;
}

/**
 * The checks for parts of a page that changed (PLAN §9.3): element rules over those subtrees, and the whole-document rules again,
 * because a change anywhere can alter their answer. Elements in other documents (same-origin frames) are left out, as in a full run.
 */
export async function runAxeOn(doc: Document, roots: readonly Element[], o: Omit<AxeRunOptions, 'phase' | 'session' | 'onRules'>): Promise<AxeRuleSlice[]> {
  const mod = await import('axe-core');
  const axe = mod.default ?? mod;
  const available = new Set(axe.getRules().map((r) => r.ruleId));
  const pageRules = PAGE_LEVEL_RULES.filter((id) => available.has(id));
  const exclude = o.exclusionSelector ? [o.exclusionSelector] : [];
  const common: RunOptions = { resultTypes: ['violations', 'incomplete', 'passes'], elementRef: true, iframes: false, preload: false };
  const perChunk: RunOptions = { ...common, runOnly: { type: 'tag', values: AXE_TAGS }, rules: Object.fromEntries(pageRules.map((id) => [id, { enabled: false }])) };
  const out: AxeRuleSlice[] = [];
  const passedSent = new Set<string>();
  const slices = (results: AxeResults) => toSlices(results, { ...o, onRules: () => undefined }, passedSent);
  const check = () => {
    if (o.signal?.aborted) throw new DOMException('Axe run aborted', 'AbortError');
  };

  check();
  out.push(...slices(await axe.run(doc, { ...common, runOnly: { type: 'rule', values: pageRules } })));
  const childrenFn = (e: Element) => childrenOf(e, o.isExcluded);
  for (const root of roots) {
    if (root.ownerDocument !== doc || !root.isConnected) continue;
    const top = root === doc.documentElement ? (doc.body ?? root) : root;
    const plan = planChunks<Element>(top, childrenFn, o.chunkSize);
    for (const chunk of plan.chunks) {
      check();
      await yieldToMain();
      out.push(...slices(await axe.run({ include: chunk, exclude }, perChunk)));
    }
    if (plan.containers.length > 0) {
      check();
      const children = plan.containers.flatMap((c) => childrenOf(c, () => false));
      out.push(...slices(await axe.run({ include: plan.containers, exclude: [...exclude, ...children] }, perChunk)));
    }
  }
  return out;
}

export async function runAxe(doc: Document, o: AxeRunOptions): Promise<AxeMeta> {
  const requested = o.phase ?? 'all';
  const session = o.session ?? newAxeSession();
  let phase: AxePhase = requested;
  if (requested === 'viewport' && o.viewportFirstMinElements !== undefined && doc.getElementsByTagName('*').length <= o.viewportFirstMinElements) {
    phase = 'all'; // small page: one pass is cheaper than two and the answer is the same
    session.coversPage = true;
  }
  if (requested === 'rest' && session.coversPage) return { axeMs: 0, elementsChecked: 0, containerPasses: 0 };
  if (phase === 'viewport' && !o.isOnScreen) throw new Error("runAxe: the 'viewport' phase needs isOnScreen");

  const mod = await import('axe-core');
  const axe = mod.default ?? mod;
  const started = performance.now();
  const passedSent = session.passedSent;
  const reported = requested === 'all' ? undefined : session.reported;
  const available = new Set(axe.getRules().map((r) => r.ruleId));
  const pageRules = PAGE_LEVEL_RULES.filter((id) => available.has(id));
  const exclude = o.exclusionSelector ? [o.exclusionSelector] : [];

  // No network (RULES.md rule 1): axe must not preload the page's stylesheets. (axe saves and restores
  // scroll positions itself when its contrast rule scrolls.)
  const common: RunOptions = { resultTypes: ['violations', 'incomplete', 'passes'], elementRef: true, iframes: false, preload: false };
  const check = () => {
    if (o.signal?.aborted) throw new DOMException('Axe run aborted', 'AbortError');
  };

  // 1. Whole-document rules, once. A viewport run leaves them to the rest run: they need the whole page, and they must not delay what is on screen.
  if (phase !== 'viewport') {
    check();
    await o.onRules(toSlices(await axe.run(doc, { ...common, runOnly: { type: 'rule', values: pageRules } }), o, passedSent, reported));
    await yieldToMain();
  }

  // 2. Element-level rules, one subtree chunk at a time.
  const root = doc.body ?? doc.documentElement;
  const childrenFn = (e: Element) => childrenOf(e, o.isExcluded);
  let plan: ChunkPlan<Element>;
  if (phase === 'viewport') {
    // Oversized containers (typically body and main) are left to the rest run: checking one means excluding all of its children, which
    // alone cost more than the whole first screen (measured: 1.9 s against 0.7 s on a 10k-element page).
    plan = { ...planPhasedChunks<Element>(root, childrenFn, o.chunkSize, o.isOnScreen!).priority, containers: [] };
    for (const u of plan.chunks.flat()) session.checked.add(u);
  } else if (phase === 'rest') {
    plan = planPhasedChunks<Element>(root, childrenFn, o.chunkSize, (n) => session.checked.has(n)).rest;
  } else {
    plan = planChunks<Element>(root, childrenFn, o.chunkSize);
  }
  const perChunk: RunOptions = { ...common, runOnly: { type: 'tag', values: AXE_TAGS }, rules: Object.fromEntries(pageRules.map((id) => [id, { enabled: false }])) };
  for (const chunk of plan.chunks) {
    check();
    await o.onRules(toSlices(await axe.run({ include: chunk, exclude }, perChunk), o, passedSent, reported));
    await yieldToMain(); // never hold the page's main thread for more than one chunk
  }

  // 3. Containers too large for a chunk: check the container itself, without its children.
  if (plan.containers.length > 0) {
    check();
    const children = plan.containers.flatMap((c) => childrenOf(c, () => false));
    await o.onRules(toSlices(await axe.run({ include: plan.containers, exclude: [...exclude, ...children] }, perChunk), o, passedSent, reported));
  }

  return {
    axeMs: Math.round(performance.now() - started),
    elementsChecked: plan.chunkSizes.reduce((a, b) => a + b, 0) + plan.containers.length,
    containerPasses: plan.containers.length,
  };
}
