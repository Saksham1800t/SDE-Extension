// What the reduced-motion check (PLAN §8.7b) found. Pure. Not part of the score: it comes from a run the person starts.
import type { MotionItem, MotionProbeResult } from '../types/motion';

/** Movement that lasts this long, or never ends, and starts by itself needs a way to stop it (WCAG 2.2.2 Pause, Stop, Hide). */
export const LONG_MOTION_MS = 5000;

export interface MotionFinding {
  id: string;
  severity: 'warning';
  confidence: 'heuristic';
  title: string;
  explanation: string;
  fix: string;
  path: string;
  name: string;
}

export interface MotionSummary {
  /** Animations that run long or forever with the page as it is. */
  longBefore: number;
  /** Of those, how many stopped when reduced motion was asked for. */
  stopped: number;
  /** How many keep going. */
  persistent: number;
}

export interface MotionAnalysis {
  findings: MotionFinding[];
  summary: MotionSummary;
}

const isLong = (m: MotionItem): boolean => m.infinite || m.durationMs > LONG_MOTION_MS;
const keyOf = (m: MotionItem): string => `${m.path}|${m.kind}|${m.name}`;
const MAX_FINDINGS = 10;

export function analyzeMotion(result: MotionProbeResult): MotionAnalysis {
  const longBefore = new Map(result.before.filter(isLong).map((m) => [keyOf(m), m] as const));
  const persistent = result.after.filter((m) => isLong(m) && longBefore.has(keyOf(m)));
  const seen = new Set<string>();
  const findings: MotionFinding[] = [];
  for (const m of persistent) {
    const key = keyOf(m);
    if (seen.has(key)) continue;
    seen.add(key);
    if (findings.length >= MAX_FINDINGS) continue;
    findings.push({
      id: `motion-ignores-reduced::${key}`,
      severity: 'warning',
      confidence: 'heuristic',
      title: `${m.kind === 'css-transition' ? 'A transition' : 'An animation'} (${m.name}) keeps running when reduced motion is asked for`,
      explanation: `It ${m.infinite ? 'never stops' : `runs for ${Math.round(m.durationMs / 100) / 10} seconds`} and was still running with “reduce motion” chosen. Some people are made unwell by movement, and WCAG asks for a way to stop what moves by itself for more than five seconds. A loading spinner is the usual exception: it can be fine if it is small and goes away.`,
      fix: 'Wrap the animation in @media (prefers-reduced-motion: no-preference), or switch it off in @media (prefers-reduced-motion: reduce), and give the person a way to pause what has to keep moving.',
      path: m.path,
      name: m.name,
    });
  }
  const stillGoing = new Set(persistent.map(keyOf));
  const stopped = [...longBefore.keys()].filter((k) => !stillGoing.has(k)).length;
  return { findings, summary: { longBefore: longBefore.size, stopped, persistent: stillGoing.size } };
}
