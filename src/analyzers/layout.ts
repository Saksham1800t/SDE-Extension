// Layout & responsive checks (PLAN §8.4). Pure: FrameSnapshot[] in, AuditIssue[] out.
// `explanation` states why a finding was raised; the exact score impact is appended by scoring (step 11).
import type { AuditIssue, Confidence, Outcome, Severity } from '../types/audit';
import type { RuleConfig } from '../types/config';
import type { ElementSnapshot, FrameSnapshot, Rect } from '../types/snapshot';
import { round } from './parse';

const CLIPPING = new Set(['hidden', 'clip', 'auto', 'scroll']);
const FORM_CONTROLS = new Set(['input', 'textarea', 'select']);

export const LAYOUT_RULES = {
  overflow: 'layout/horizontal-overflow',
  clippedText: 'layout/clipped-text',
  nestedScroll: 'layout/nested-scroll',
  fixedObstruction: 'layout/fixed-obstruction',
} as const;

// ---------- helpers ----------

/** Area of the union of rectangles (coordinate compression; inputs are few). */
export function unionArea(rects: readonly Rect[]): number {
  const rs = rects.filter((r) => r.width > 0 && r.height > 0);
  if (rs.length === 0) return 0;
  const xs = [...new Set(rs.flatMap((r) => [r.x, r.x + r.width]))].sort((a, b) => a - b);
  let area = 0;
  for (let i = 0; i < xs.length - 1; i++) {
    const x0 = xs[i]!;
    const x1 = xs[i + 1]!;
    const spans = rs
      .filter((r) => r.x <= x0 && r.x + r.width >= x1)
      .map((r) => [r.y, r.y + r.height] as const)
      .sort((a, b) => a[0] - b[0]);
    let covered = 0;
    let curEnd = -Infinity;
    for (const [y0, y1] of spans) {
      const start = Math.max(y0, curEnd);
      if (y1 > start) covered += y1 - start;
      curEnd = Math.max(curEnd, y1);
    }
    area += covered * (x1 - x0);
  }
  return area;
}

function clipToViewport(r: Rect, vw: number, vh: number): Rect {
  const x0 = Math.max(0, r.x);
  const y0 = Math.max(0, r.y);
  const x1 = Math.min(vw, r.x + r.width);
  const y1 = Math.min(vh, r.y + r.height);
  return { x: x0, y: y0, width: Math.max(0, x1 - x0), height: Math.max(0, y1 - y0) };
}

interface IssueInput {
  ruleId: string;
  group: string;
  value: string;
  severity: Severity;
  confidence: Confidence;
  outcome?: Outcome;
  critical?: boolean;
  title: string;
  explanation: string;
  evidence: Record<string, string>;
  elements: readonly ElementSnapshot[];
  currentValue: string;
  expectedValue?: string;
  fix: string;
  helpUrl?: string;
}

function makeIssue(i: IssueInput, cfg: RuleConfig): AuditIssue {
  const shown = i.elements.slice(0, cfg.issueElementCap);
  return {
    dedupeKey: `${i.ruleId}::${i.group}::${i.value}`,
    ruleId: i.ruleId,
    source: 'native',
    category: 'layout-responsive',
    severity: i.severity,
    ...(i.critical ? { criticalDomain: 'layout' as const } : {}),
    confidence: i.confidence,
    outcome: i.outcome ?? 'fail',
    title: i.title,
    explanation: i.explanation,
    evidence: i.evidence,
    occurrenceCount: i.elements.length,
    elementIds: shown.map((e) => e.id),
    selectors: shown.map((e) => e.selector),
    currentValue: i.currentValue,
    ...(i.expectedValue ? { expectedValue: i.expectedValue } : {}),
    fix: i.fix,
    ...(i.helpUrl ? { helpUrl: i.helpUrl } : {}),
  };
}

function groupBySignature(els: readonly ElementSnapshot[]): Map<string, ElementSnapshot[]> {
  const m = new Map<string, ElementSnapshot[]>();
  for (const e of els) {
    const list = m.get(e.structuralSignature);
    if (list) list.push(e);
    else m.set(e.structuralSignature, [e]);
  }
  return m;
}

// ---------- horizontal overflow ----------

/**
 * Is `e` clipped or scrolled by an ancestor on the x axis? An absolutely positioned element is only
 * clipped by overflow containers at or above its containing block, so static ancestors in between
 * do not count.
 */
function isClippedHorizontally(e: ElementSnapshot, byId: ReadonlyMap<string, ElementSnapshot>): boolean {
  let escaping = e.positioning.position === 'absolute';
  let a = e.parentId ? byId.get(e.parentId) : undefined;
  while (a) {
    const pos = a.positioning.position;
    if (!(escaping && pos === 'static')) {
      if (CLIPPING.has(a.styles.overflowX)) return true;
      if (pos === 'fixed') return false; // a fixed ancestor is laid out against the viewport, not its parents
      escaping = pos === 'absolute';
    }
    a = a.parentId ? byId.get(a.parentId) : undefined;
  }
  return false;
}

function horizontalOverflow(frame: FrameSnapshot, own: readonly ElementSnapshot[], byId: ReadonlyMap<string, ElementSnapshot>, cfg: RuleConfig): AuditIssue[] {
  const { scrollWidth, clientWidth } = frame.documentScroll;
  const tol = cfg.overflowTolerancePx;
  if (scrollWidth <= clientWidth + tol) return [];

  const limit = clientWidth + tol;
  const candidates = own.filter(
    (e) => e.visible && e.positioning.position !== 'fixed' && e.rectDoc.x + e.rectDoc.width > limit && !isClippedHorizontally(e, byId),
  );
  const candidateIds = new Set(candidates.map((c) => c.id));
  const hasCandidateAncestor = (e: ElementSnapshot): boolean => {
    for (let a = e.parentId ? byId.get(e.parentId) : undefined; a; a = a.parentId ? byId.get(a.parentId) : undefined) {
      if (candidateIds.has(a.id)) return true;
    }
    return false;
  };
  const culprits = candidates.filter((c) => !hasCandidateAncestor(c));
  const pageEvidence = { scrollWidth: String(scrollWidth), clientWidth: String(clientWidth), overflowPx: String(scrollWidth - clientWidth) };
  const helpUrl = 'https://www.w3.org/WAI/WCAG22/Understanding/reflow.html';

  if (culprits.length === 0) {
    // The page reports overflow but every box that sticks out is clipped. Do not guess a culprit.
    return [
      makeIssue({
        ruleId: LAYOUT_RULES.overflow, group: 'unisolated', value: 'page', severity: 'info', confidence: 'heuristic', outcome: 'needs-review',
        title: 'Page is wider than the viewport, culprit not isolated',
        explanation: `The document is ${scrollWidth}px wide in a ${clientWidth}px viewport, but every element that extends past the edge is clipped by an ancestor, so no single culprit could be identified.`,
        evidence: pageEvidence, elements: [], currentValue: `${scrollWidth}px wide`, expectedValue: `${clientWidth}px`,
        fix: 'In DevTools, look for an element wider than the viewport (a fixed width, a long unbroken string, a wide image or table, a negative margin or a transform).',
        helpUrl,
      }, cfg),
    ];
  }

  // Primary content: the main landmark, anything that contains it, or any box taller than 30% of the viewport.
  const mainAncestors = new Set<string>();
  for (const m of own.filter((e) => e.tagName === 'main' || e.role === 'main')) {
    for (let a: ElementSnapshot | undefined = m; a; a = a.parentId ? byId.get(a.parentId) : undefined) mainAncestors.add(a.id);
  }
  const isPrimary = (c: ElementSnapshot) => mainAncestors.has(c.id) || c.rectDoc.height > cfg.criticalOverflowViewportShare * frame.viewport.height;

  const issues: AuditIssue[] = [];
  for (const primary of [true, false]) {
    const group = culprits.filter((c) => isPrimary(c) === primary);
    if (group.length === 0) continue;
    const worst = Math.max(...group.map((c) => c.rectDoc.x + c.rectDoc.width - clientWidth));
    issues.push(
      makeIssue({
        ruleId: LAYOUT_RULES.overflow, group: primary ? 'primary' : 'other', value: 'page',
        severity: primary ? 'critical' : 'warning', critical: primary, confidence: 'definite',
        title: primary ? 'Main content causes horizontal scrolling' : 'Page scrolls horizontally',
        explanation: `The document is ${scrollWidth}px wide in a ${clientWidth}px viewport. ${group.length === 1 ? 'This element is' : `These ${group.length} elements are`} the outermost ${primary ? 'content-bearing ' : ''}box${group.length === 1 ? '' : 'es'} extending past the right edge (by up to ${round(worst, 0)}px) with no ancestor clipping ${group.length === 1 ? 'it' : 'them'}. Content that needs horizontal scrolling fails WCAG 1.4.10 Reflow.`,
        evidence: { ...pageEvidence, culprits: String(group.length), worstOverflowPx: String(round(worst, 0)) },
        elements: group, currentValue: `${scrollWidth}px wide`, expectedValue: `<= ${clientWidth}px`,
        fix: `Constrain the overflowing element${group.length === 1 ? '' : 's'}: use max-width: 100% instead of a fixed width, add min-width: 0 to flex/grid children, set overflow-wrap: anywhere on long strings, or make wide tables/images scroll inside their own overflow-x: auto wrapper.`,
        helpUrl,
      }, cfg),
    );
  }
  return issues;
}

// ---------- clipped text ----------

/** A box this small cannot show text to anyone; it is the standard way to keep a label for screen readers only. */
const VISUALLY_HIDDEN_PX = 1;

function clippedText(own: readonly ElementSnapshot[], cfg: RuleConfig): AuditIssue[] {
  const clipped = own.filter((e) => {
    const sc = e.scroll;
    if (!sc || !e.visible || e.textLength === 0 || FORM_CONTROLS.has(e.tagName)) return false;
    if (e.rectDoc.width <= VISUALLY_HIDDEN_PX || e.rectDoc.height <= VISUALLY_HIDDEN_PX) return false; // the "screen reader only" pattern: a 1px box that clips its text on purpose
    if (e.styles.overflowX !== 'hidden' && e.styles.overflowX !== 'clip') return false;
    if (e.styles.textOverflow === 'ellipsis' || e.styles.webkitLineClamp !== 'none') return false; // truncation is signposted
    return sc.scrollWidth > sc.clientWidth + cfg.overflowTolerancePx;
  });
  return [...groupBySignature(clipped).entries()].map(([signature, els]) => {
    const hidden = Math.max(...els.map((e) => e.scroll!.scrollWidth - e.scroll!.clientWidth));
    return makeIssue({
      ruleId: LAYOUT_RULES.clippedText, group: signature, value: 'clipped', severity: 'warning', confidence: 'likely',
      title: 'Text is cut off without an ellipsis',
      explanation: `${els.length === 1 ? 'This element hides' : `These ${els.length} similar elements hide`} up to ${hidden}px of text with overflow: hidden, and there is no text-overflow: ellipsis or line-clamp to show that it was truncated. Readers cannot tell that content is missing.`,
      evidence: { hiddenPx: String(hidden), scrollWidth: String(els[0]!.scroll!.scrollWidth), clientWidth: String(els[0]!.scroll!.clientWidth) },
      elements: els, currentValue: `${hidden}px of text hidden`, expectedValue: 'text fully visible or truncated with an ellipsis',
      fix: 'Let the text wrap (remove white-space: nowrap), widen the container, or truncate visibly with overflow: hidden; text-overflow: ellipsis; white-space: nowrap and expose the full text in a title or tooltip.',
    }, cfg);
  });
}

// ---------- nested scroll containers ----------

function nestedScroll(frame: FrameSnapshot, own: readonly ElementSnapshot[], byId: ReadonlyMap<string, ElementSnapshot>, cfg: RuleConfig): AuditIssue[] {
  const minHeight = cfg.nestedScrollMinViewportShare * frame.viewport.height;
  const scrollers = new Map<string, ElementSnapshot>();
  for (const e of own) {
    const sc = e.scroll;
    if (!sc || !e.visible || e.tagName === 'html' || e.tagName === 'body') continue;
    if ((e.styles.overflowY === 'auto' || e.styles.overflowY === 'scroll') && sc.scrollHeight > sc.clientHeight + cfg.overflowTolerancePx && e.rectDoc.height > minHeight) {
      scrollers.set(e.id, e);
    }
  }
  const nested: Array<{ inner: ElementSnapshot; outer: ElementSnapshot }> = [];
  for (const inner of scrollers.values()) {
    for (let a = inner.parentId ? byId.get(inner.parentId) : undefined; a; a = a.parentId ? byId.get(a.parentId) : undefined) {
      const outer = scrollers.get(a.id);
      if (outer) {
        nested.push({ inner, outer });
        break;
      }
    }
  }
  return [...groupBySignature(nested.map((n) => n.inner)).entries()].map(([signature, els]) => {
    const outer = nested.find((n) => n.inner.id === els[0]!.id)!.outer;
    return makeIssue({
      ruleId: LAYOUT_RULES.nestedScroll, group: signature, value: 'nested', severity: 'warning', confidence: 'heuristic',
      title: 'Scrolling area inside another scrolling area',
      explanation: `${els.length === 1 ? 'A vertical scroller' : `${els.length} vertical scrollers`} taller than half the viewport sit${els.length === 1 ? 's' : ''} inside another tall vertical scroller (${outer.selector}). Two scroll regions on one axis trap wheel and touch scrolling.`,
      evidence: { outer: outer.selector, innerHeight: String(round(els[0]!.rectDoc.height, 0)), viewportHeight: String(frame.viewport.height) },
      elements: els, currentValue: 'nested vertical scroll containers', expectedValue: 'one scroll region per axis',
      fix: 'Remove overflow-y from one of the two containers, or give the inner one a smaller fixed height so the outer region can scroll past it.',
    }, cfg);
  });
}

// ---------- fixed / sticky obstruction ----------

function fixedObstruction(frame: FrameSnapshot, own: readonly ElementSnapshot[], cfg: RuleConfig): AuditIssue[] {
  const { height: vh } = frame.viewport;
  // Boxes are laid out in the width left after a classic scrollbar, so measure against that.
  const vw = frame.documentScroll.clientWidth > 0 ? frame.documentScroll.clientWidth : frame.viewport.width;
  if (vw <= 0 || vh <= 0 || frame.viewport.width > cfg.mobileMaxWidth) return [];
  const boxes = own
    .filter((e) => e.visible && (e.positioning.position === 'fixed' || e.positioning.position === 'sticky') && Number(e.styles.opacity) > 0 && e.styles.pointerEvents !== 'none')
    .map((e) => ({ e, rect: clipToViewport(e.rectViewport, vw, vh) }))
    .filter((b) => b.rect.width > 0 && b.rect.height > 0)
    .sort((a, b) => b.rect.width * b.rect.height - a.rect.width * a.rect.height)
    .slice(0, 50);
  const share = unionArea(boxes.map((b) => b.rect)) / (vw * vh);
  if (share <= cfg.fixedObstructionShare) return [];
  const pct = Math.round(share * 100);
  return [
    makeIssue({
      ruleId: LAYOUT_RULES.fixedObstruction, group: 'page', value: 'mobile', severity: 'warning', confidence: 'likely',
      title: 'Fixed or sticky elements cover much of a small screen',
      explanation: `Fixed and sticky elements cover ${pct}% of a ${vw}×${vh} viewport (limit ${Math.round(cfg.fixedObstructionShare * 100)}%). On small screens they leave little room for content and can hide focused controls.`,
      evidence: { coverage: `${pct}%`, viewport: `${vw}x${vh}`, elements: String(boxes.length) },
      elements: boxes.map((b) => b.e), currentValue: `${pct}% of the viewport`, expectedValue: `<= ${Math.round(cfg.fixedObstructionShare * 100)}%`,
      fix: 'Shrink or collapse fixed bars on small screens (hide on scroll, use position: static below the breakpoint) and add scroll-padding-top/bottom equal to their height so focused elements are not covered.',
      helpUrl: 'https://www.w3.org/WAI/WCAG22/Understanding/focus-not-obscured-minimum.html',
    }, cfg),
  ];
}

// ---------- entry point ----------

export function analyzeLayout(frames: readonly FrameSnapshot[], cfg: RuleConfig): AuditIssue[] {
  const issues: AuditIssue[] = [];
  for (const frame of frames) {
    const byId = new Map(frame.elements.map((e) => [e.id, e] as const));
    // Elements of same-origin iframe documents have their own viewport and scroll data, which is not captured.
    const own = frame.elements.filter((e) => e.documentId === null);
    issues.push(...horizontalOverflow(frame, own, byId, cfg), ...nestedScroll(frame, own, byId, cfg), ...fixedObstruction(frame, own, cfg));
    issues.push(...clippedText(frame.elements, cfg)); // element-local, so valid in any document
  }
  return issues;
}

/**
 * How many of the four layout rules had something to evaluate on this page. A rule with nothing to
 * look at (no text clipped by overflow, no tall scroller, no phone-sized viewport) is not applicable.
 */
export function layoutApplicableChecks(frames: readonly FrameSnapshot[], cfg: RuleConfig): number {
  let clipped = false;
  let scroller = false;
  let mobile = false;
  for (const f of frames) {
    mobile ||= f.viewport.width > 0 && f.viewport.width <= cfg.mobileMaxWidth;
    for (const e of f.elements) {
      if (!e.scroll || !e.visible) continue;
      clipped ||= e.textLength > 0 && (e.styles.overflowX === 'hidden' || e.styles.overflowX === 'clip') && !FORM_CONTROLS.has(e.tagName);
      scroller ||= e.documentId === null && (e.styles.overflowY === 'auto' || e.styles.overflowY === 'scroll') && e.tagName !== 'html' && e.tagName !== 'body';
    }
  }
  const hasDocument = frames.length > 0;
  return [hasDocument, clipped, scroller, mobile].filter(Boolean).length; // horizontal overflow is always evaluable
}
