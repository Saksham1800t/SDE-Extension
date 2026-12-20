// What the key-handler check (PLAN §8.6) found. Pure. Not part of the score: it comes from a run the person starts.
import type { HandlerProbeResult, HandlerTarget } from '../types/handlers';

export interface HandlerFinding {
  id: string;
  severity: 'warning';
  confidence: 'likely';
  title: string;
  explanation: string;
  fix: string;
  path: string;
  role: string;
}

/** A control the listeners alone cannot settle. */
export interface HandlerDoubt {
  path: string;
  role: string;
  reason: string;
}

export interface HandlerSummary {
  /** Custom controls looked at. */
  controls: number;
  /** Listen for keys themselves. */
  handled: number;
  /** Listen for the mouse and for no key anywhere. */
  mouseOnly: number;
  /** Something above them listens, so it cannot be told. */
  unsure: number;
  /** Nothing listens for the mouse or for keys. */
  silent: number;
}

export interface HandlerAnalysis {
  findings: HandlerFinding[];
  doubts: HandlerDoubt[];
  summary: HandlerSummary;
}

const MAX_LISTED = 10;
const KEY_FOR: Record<HandlerTarget['role'], string> = { button: 'Enter and Space', link: 'Enter', checkbox: 'Space', switch: 'Space' };

export function analyzeListeners(result: HandlerProbeResult): HandlerAnalysis {
  const findings: HandlerFinding[] = [];
  const doubts: HandlerDoubt[] = [];
  const summary: HandlerSummary = { controls: result.targets.length, handled: 0, mouseOnly: 0, unsure: 0, silent: 0 };
  const doubt = (t: HandlerTarget, reason: string) => {
    summary.unsure++;
    if (doubts.length < MAX_LISTED) doubts.push({ path: t.path, role: t.role, reason });
  };
  for (const t of result.targets) {
    if (t.ownKey) {
      summary.handled++;
    } else if (t.aboveKey) {
      doubt(t, 'Keys are listened for higher up in the page, as frameworks such as React do, so it cannot be told whether this control answers them.');
    } else if (t.ownClick) {
      summary.mouseOnly++;
      if (findings.length >= MAX_LISTED) continue;
      findings.push({
        id: `keyboard-mouse-only::${t.path}`,
        severity: 'warning',
        confidence: 'likely',
        title: `A custom ${t.role} answers the mouse but no key`,
        explanation: `It can take focus and listens for clicks, but nothing on it or above it listens for key presses, so ${KEY_FOR[t.role]} do nothing. A browser only turns keys into clicks for its own controls (WCAG 2.1.1).`,
        fix: `Use a native ${t.role === 'link' ? '<a href>' : t.role === 'checkbox' ? '<input type="checkbox">' : '<button>'} instead, or handle ${KEY_FOR[t.role]} in a keydown listener.`,
        path: t.path,
        role: t.role,
      });
    } else if (t.aboveClick) {
      doubt(t, 'Clicks are listened for higher up and no key is, but it cannot be told whether that listener is for this control.');
    } else {
      summary.silent++;
    }
  }
  return { findings, doubts, summary };
}
