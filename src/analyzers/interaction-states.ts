// What the interaction-state probe (PLAN §8.7c) found, turned into findings. Pure: takes the probe result, returns a list.
// These are kept apart from the page's score: they come from a run the person starts, with the debugger, not from the scan.
import type { ComponentCluster } from '../types/audit';
import { MAX_PROBE_TARGETS, type StateProbe, type StateProbeResult, type StateTarget } from '../types/states';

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
      out.push({ elementId: m.elementId, selector: m.selector, group: c.clusterId, kind: c.componentType });
    }
  }
  return out;
}

export type StateFindingKind = 'no-focus-indicator' | 'no-hover-change';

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

export interface StateSummary {
  checked: number;
  /** Not counting disabled elements. */
  withFocusIndicator: number;
  withHoverChange: number;
  withPressedChange: number;
  /** Elements the probe could not find in the page. */
  unresolved: number;
}

export interface StateAnalysis {
  findings: StateFinding[];
  summary: StateSummary;
}

export function analyzeStates(result: StateProbeResult): StateAnalysis {
  const live = result.probes.filter((p) => !p.disabled);
  const findings: StateFinding[] = [];
  for (const p of live) if (p.changes['focus-visible'].length === 0) findings.push(noFocus(p));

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
      unresolved: result.unresolved,
    },
  };
}
