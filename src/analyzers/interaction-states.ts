// What the interaction-state probe (PLAN §8.7c) found, turned into findings. Pure: takes the probe result, returns a list.
// These are kept apart from the page's score: they come from a run the person starts, with the debugger, not from the scan.
import type { ComponentCluster } from '../types/audit';
import { DEFAULT_RULE_CONFIG } from '../types/config';
import { MAX_PROBE_TARGETS, PROBE_STATES, type ProbeState, type StateProbe, type StateProbeResult, type StateTarget, type TextLook } from '../types/states';
import { contrastRatio, isLargeText, over, parseColor } from './contrast';
import { round } from './parse';

/** Only elements a person can reach with a keyboard or pointer. Cards and badges are not expected to react. */
const INTERACTIVE = new Set(['button', 'input', 'select']);
/** At most this many from one group: enough to tell the usual look from an odd one, and it keeps the probe short. */
export const MAX_PER_GROUP = 12;
/** A group needs this many probed members before "the others change and this one does not" means anything. */
export const MIN_GROUP = 3;
/** The share of a group that must change on hover for a member that does not to stand out. */
export const HOVER_MAJORITY = 0.6;

/** The elements to look at, taken from the groups the scan found. */
export function pickStateTargets(clusters: readonly ComponentCluster[]): StateTarget[] {
  const out: StateTarget[] = [];
  for (const c of clusters) {
    if (!INTERACTIVE.has(c.componentType)) continue;
    for (const m of (c.members ?? []).slice(0, MAX_PER_GROUP)) {
      if (out.length >= MAX_PROBE_TARGETS) return out;
      out.push({ elementId: m.elementId, selector: m.selector, group: c.clusterId, kind: c.componentType, ownText: m.ownText === true });
    }
  }
  return out;
}

export type StateFindingKind = 'no-focus-indicator' | 'no-hover-change' | 'low-contrast-in-state' | 'disabled-looks-enabled' | 'disabled-reacts-to-hover';

export interface StateFinding {
  id: string;
  kind: StateFindingKind;
  severity: 'warning' | 'info';
  confidence: 'likely' | 'heuristic';
  title: string;
  explanation: string;
  fix: string;
  elementId: string;
  selector: string;
  group: string;
}

const noFocus = (p: StateProbe): StateFinding => ({
  id: `no-focus-indicator::${p.elementId}`,
  kind: 'no-focus-indicator',
  severity: 'warning',
  confidence: 'likely',
  title: `A ${p.kind} shows nothing when it is reached with the keyboard`,
  explanation: 'With keyboard focus on it, nothing about how it looks changes: no outline, ring, shadow, border or color change. Someone using the keyboard cannot tell where they are (WCAG 2.4.7 Focus Visible).',
  fix: 'Add a :focus-visible style, for example outline: 2px solid currentColor; outline-offset: 2px. Do not remove the outline without putting something in its place.',
  elementId: p.elementId,
  selector: p.selector,
  group: p.group,
});

const noHover = (p: StateProbe, changing: number, total: number): StateFinding => ({
  id: `no-hover-change::${p.elementId}`,
  kind: 'no-hover-change',
  severity: 'info',
  confidence: 'heuristic',
  title: `A ${p.kind} does not react to the pointer, unlike the others like it`,
  explanation: `${changing} of the ${total} similar ${p.kind}s that were checked change when hovered; this one does not. It may be on purpose, or a hover style that was missed on one variant.`,
  fix: 'Give it the same :hover style as the others, or leave it if it is meant to look inert.',
  elementId: p.elementId,
  selector: p.selector,
  group: p.group,
});

const looksEnabled = (p: StateProbe): StateFinding => ({
  id: `disabled-looks-enabled::${p.elementId}`,
  kind: 'disabled-looks-enabled',
  severity: 'warning',
  confidence: 'heuristic',
  title: `A disabled ${p.kind} looks the same as the enabled ones like it`,
  explanation: 'Its colors, border, shadow and opacity are exactly those of an enabled one in its group, so nothing on screen says it cannot be used. It may be told apart by its cursor or its text, which a person using touch or a screen magnifier may not notice.',
  fix: 'Give disabled controls a look of their own, for example a lighter color and background, or reduced opacity, as well as cursor: not-allowed.',
  elementId: p.elementId,
  selector: p.selector,
  group: p.group,
});

const disabledReacts = (p: StateProbe): StateFinding => ({
  id: `disabled-reacts-to-hover::${p.elementId}`,
  kind: 'disabled-reacts-to-hover',
  severity: 'info',
  confidence: 'heuristic',
  title: `A disabled ${p.kind} still changes when it is hovered`,
  explanation: `It changes (${p.changes.hover.join(', ')}) under the pointer as an enabled one does, which suggests it can be pressed.`,
  fix: 'Keep the hover style off disabled controls, for example button:hover:not(:disabled).',
  elementId: p.elementId,
  selector: p.selector,
  group: p.group,
});

const STATE_WORDS: Record<ProbeState, string> = { hover: 'hovered', 'focus-visible': 'focused with the keyboard', active: 'pressed' };

/** The contrast of the text against the element's own background, or null when the two colors do not settle it. */
export function textContrast(look: TextLook): number | null {
  if (look.unclear) return null;
  const background = parseColor(look.background);
  const color = parseColor(look.color);
  if (!background || !color || background.a < 1) return null; // what shows through is not known from here
  return contrastRatio(over(color, background), background);
}

/**
 * States in which the text becomes harder to read than WCAG AA allows. Text that is already too faint at rest is left to the
 * scan's accessibility checks, so only what a state brings about is reported here.
 */
function lowContrast(p: StateProbe): { finding: StateFinding | null; judged: boolean } {
  if (!p.text) return { finding: null, judged: false };
  const { looks, fontSizePx, fontWeight } = p.text;
  const needed = isLargeText(fontSizePx, fontWeight, DEFAULT_RULE_CONFIG) ? DEFAULT_RULE_CONFIG.contrastAALarge : DEFAULT_RULE_CONFIG.contrastAA;
  const atRest = textContrast(looks.rest);
  const ratios = PROBE_STATES.map((state) => ({ state, ratio: textContrast(looks[state]), look: looks[state] }));
  const judged = ratios.some((r) => r.ratio !== null);
  if (atRest !== null && atRest < needed) return { finding: null, judged };
  const failing = ratios.filter((r): r is typeof r & { ratio: number } => r.ratio !== null && r.ratio < needed && (r.look.color !== looks.rest.color || r.look.background !== looks.rest.background));
  if (failing.length === 0) return { finding: null, judged };
  const worst = failing.reduce((a, b) => (b.ratio < a.ratio ? b : a));
  const when = failing.map((f) => STATE_WORDS[f.state]).join(', ');
  return {
    judged,
    finding: {
      id: `low-contrast-in-state::${p.elementId}`,
      kind: 'low-contrast-in-state',
      severity: 'warning',
      confidence: 'likely',
      title: `Text on a ${p.kind} drops to ${round(worst.ratio, 2)}:1 when it is ${when} (${needed}:1 needed)`,
      explanation: `Not too faint at rest, but too faint in a state: ${worst.look.color} on ${worst.look.background} when ${STATE_WORDS[worst.state]} (WCAG 1.4.3 Contrast).`,
      fix: 'Keep the text and background of every state far enough apart: darken the background or lighten the text for that state.',
      elementId: p.elementId,
      selector: p.selector,
      group: p.group,
    },
  };
}

export interface StateSummary {
  checked: number;
  /** Not counting disabled elements. */
  withFocusIndicator: number;
  withHoverChange: number;
  withPressedChange: number;
  /** Elements whose text contrast could be worked out in at least one state. */
  contrastJudged: number;
  /** Elements the probe could not find in the page. */
  unresolved: number;
  /** Disabled elements, which are not tried in the states above but are compared with the enabled ones. */
  disabled: number;
}

export interface StateAnalysis {
  findings: StateFinding[];
  summary: StateSummary;
}

export function analyzeStates(result: StateProbeResult): StateAnalysis {
  const live = result.probes.filter((p) => !p.disabled);
  const findings: StateFinding[] = [];
  for (const p of live) if (p.changes['focus-visible'].length === 0) findings.push(noFocus(p));

  let contrastJudged = 0;
  for (const p of live) {
    const { finding, judged } = lowContrast(p);
    if (judged) contrastJudged++;
    if (finding) findings.push(finding);
  }

  // A disabled element should not look like the enabled ones of its group, nor react to the pointer as they do.
  const disabled = result.probes.filter((p) => p.disabled);
  const enabledLooks = new Map<string, Set<string>>();
  for (const p of live) if (p.look !== undefined) enabledLooks.set(p.group, (enabledLooks.get(p.group) ?? new Set()).add(p.look));
  for (const p of disabled) {
    if (p.look !== undefined && enabledLooks.get(p.group)?.has(p.look)) findings.push(looksEnabled(p));
    if (p.changes.hover.length > 0) findings.push(disabledReacts(p));
  }

  const groups = new Map<string, StateProbe[]>();
  for (const p of live) groups.set(p.group, [...(groups.get(p.group) ?? []), p]);
  for (const members of groups.values()) {
    if (members.length < MIN_GROUP) continue;
    const changing = members.filter((m) => m.changes.hover.length > 0).length;
    if (changing === members.length || changing / members.length < HOVER_MAJORITY) continue;
    for (const m of members) if (m.changes.hover.length === 0) findings.push(noHover(m, changing, members.length));
  }

  return {
    findings,
    summary: {
      checked: live.length,
      withFocusIndicator: live.filter((p) => p.changes['focus-visible'].length > 0).length,
      withHoverChange: live.filter((p) => p.changes.hover.length > 0).length,
      withPressedChange: live.filter((p) => p.changes.active.length > 0).length,
      contrastJudged,
      unresolved: result.unresolved,
      disabled: disabled.length,
    },
  };
}
