// What the keyboard walk (PLAN §8.6) found, turned into findings. Pure: takes the walk, returns a list. Kept apart from the page's
// score for the same reason as the interaction-state check: it comes from a run the person starts, not from the scan.
import type { KeyboardWalk, KeyStop, WalkEnd } from '../types/keyboard';

export type WalkFindingKind = 'keyboard-trap' | 'focus-obscured' | 'focus-hidden' | 'not-reached' | 'no-focus-ring';

export interface WalkFinding {
  id: string;
  kind: WalkFindingKind;
  severity: 'critical' | 'warning' | 'info';
  confidence: 'likely' | 'heuristic';
  title: string;
  explanation: string;
  fix: string;
  /** Where the element is in the page (masked), and what it is called. For "not reached" it is the first one and `more` is how many others. */
  path: string;
  label: string;
  more: number;
}

export interface WalkSummary {
  stops: number;
  ended: WalkEnd;
  tabbable: number;
  notReached: number;
  /** Stops whose look with and without focus could be compared, and how many of those show nothing. */
  focusRing: { compared: number; missing: number };
}

export interface WalkAnalysis {
  findings: WalkFinding[];
  summary: WalkSummary;
}

const MAX_EXAMPLES = 5;
/** Names this many stops with no focus ring; the summary counts all of them. */
const MAX_RING_FINDINGS = 10;

/** How a stop is named to a person: its label when it has one, else what it is. */
export const stopName = (s: Pick<KeyStop, 'tag' | 'role' | 'label'>): string => (s.label ? `${s.role ?? s.tag} “${s.label}”` : (s.role ?? s.tag));

const base = { more: 0 } as const;

export function analyzeWalk(walk: KeyboardWalk): WalkAnalysis {
  const findings: WalkFinding[] = [];

  if (walk.ended === 'stuck' && walk.stops.length > 0) {
    const s = walk.stops[walk.stops.length - 1]!;
    findings.push({
      id: `keyboard-trap::${s.path}`, kind: 'keyboard-trap', severity: 'critical', confidence: 'likely',
      title: `Keyboard focus is stuck on ${stopName(s)}`,
      explanation: 'Pressing Tab on it did not move focus anywhere. A person using only a keyboard cannot get past it (WCAG 2.1.2 No Keyboard Trap). It may be a control that deliberately uses Tab, such as a code editor, which still needs another way out.',
      fix: 'Let Tab and Shift+Tab move focus on, or tell the person which key leaves the control and make that key work.',
      path: s.path, label: s.label, ...base,
    });
  }

  for (const s of walk.stops) {
    if (s.inFrame) continue; // what happens inside a frame cannot be seen from here
    if (s.sampledPoints > 0 && s.coveredPoints === s.sampledPoints && !s.hidden && !s.offscreen) {
      findings.push({
        id: `focus-obscured::${s.path}`, kind: 'focus-obscured', severity: 'warning', confidence: 'likely',
        title: `${stopName(s)} is covered when it has keyboard focus`,
        explanation: 'Every point checked across it, once focus had scrolled it into view, shows something else on top, such as a sticky header, a banner or a cookie bar. A person tabbing to it cannot see where they are (WCAG 2.4.11 Focus Not Obscured).',
        fix: 'Give the page scroll-padding for fixed bars (scroll-padding-top), or move what covers it out of the way when something behind it takes focus.',
        path: s.path, label: s.label, ...base,
      });
    } else if (s.hidden || s.offscreen) {
      findings.push({
        id: `focus-hidden::${s.path}`, kind: 'focus-hidden', severity: 'warning', confidence: 'heuristic',
        title: `Focus lands on ${stopName(s)}, which cannot be seen`,
        explanation: s.offscreen ? 'It is outside the window even after the browser tried to scroll it into view.' : 'It has no size, is hidden, or is fully transparent. This is expected for a visually hidden checkbox or radio whose styled stand-in shows the focus, and a problem otherwise.',
        fix: 'Make the focused element visible, or show the focus on the element that stands in for it. Do not put hidden things in the tab order.',
        path: s.path, label: s.label, ...base,
      });
    }
  }

  const seen = (s: KeyStop) => !s.inFrame && !s.hidden && !s.offscreen;
  const compared = walk.stops.filter((s) => s.focusRing !== undefined && seen(s));
  const bare = compared.filter((s) => s.focusRing === 'none');
  for (const s of bare.slice(0, MAX_RING_FINDINGS)) {
    findings.push({
      id: `no-focus-ring::${s.path}`, kind: 'no-focus-ring', severity: 'warning', confidence: 'likely',
      title: `${stopName(s)} shows nothing when it has keyboard focus`,
      explanation: 'Compared with the same element without focus, nothing about it, its parts, its parent, its first children or the element after it looks different: no outline, ring, shadow, border or color change. A person using the keyboard cannot tell where they are (WCAG 2.4.7 Focus Visible). If focus is shown on something farther away, this can be ignored.',
      fix: 'Add a :focus-visible style, for example outline: 2px solid currentColor; outline-offset: 2px. Do not remove the outline without putting something in its place.',
      path: s.path, label: s.label, ...base,
    });
  }

  const visited = new Set(walk.stops.map((s) => s.path));
  const missed = walk.tabbable.filter((p) => !visited.has(p));
  const complete = walk.ended === 'cycle' || walk.ended === 'left-page';
  if (complete && !walk.modalOpen && missed.length > 0) {
    findings.push({
      id: `not-reached::${missed[0]}`, kind: 'not-reached', severity: 'info', confidence: 'heuristic',
      title: `${missed.length} element${missed.length === 1 ? '' : 's'} that look like they can be reached with Tab ${missed.length === 1 ? 'was' : 'were'} not`,
      explanation: `Focus went through ${walk.stops.length} stop${walk.stops.length === 1 ? '' : 's'} and came back or left the page without visiting ${missed.length === 1 ? 'one' : 'them'}. The page may close its own tab order early, skip them with tabindex, or they may be controls that only appear in some states. This list is the page's own idea of what is tabbable, so it can be wrong.`,
      fix: 'Check these controls can be reached with the keyboard, in a sensible order.',
      path: missed[0]!, label: '', more: Math.min(missed.length, MAX_EXAMPLES + 1) - 1,
    });
  }

  return {
    findings,
    summary: { stops: walk.stops.length, ended: walk.ended, tabbable: walk.tabbable.length, notReached: complete && !walk.modalOpen ? missed.length : 0, focusRing: { compared: compared.length, missing: bare.length } },
  };
}

export const WALK_END_TEXT: Record<WalkEnd, string> = {
  cycle: 'focus went all the way round',
  'left-page': 'focus left the page and did not come back',
  stuck: 'focus stopped moving',
  limit: 'the walk stopped at its limit, so only the first stops were checked',
};
