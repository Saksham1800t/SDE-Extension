// Runs the analyzers off the panel's main thread (PLAN §5.2). Chunks stream in during a scan; a
// throttled partial analysis lets the Health Report render progressively. The axe stage streams in
// after the native results and only re-scores; the report never waits for it.
import { analyze } from '../../analyzers';
import { mergeAxe, mergeElements } from '../../analyzers/live-merge';
import type { AxeRuleSlice, AxeStage } from '../../types/a11y';
import type { Coverage } from '../../types/analysis';
import type { RuleConfig, ScoringConfig } from '../../types/config';
import { DEFAULT_RULE_CONFIG } from '../../types/config';
import type { FrameSnapshot } from '../../types/snapshot';
import type { FromWorker, ToWorker } from './worker-protocol';

const PARTIAL_INTERVAL_MS = 150;

let config: RuleConfig = DEFAULT_RULE_CONFIG;
let scoring: ScoringConfig | undefined;

const frames = new Map<number, FrameSnapshot>();
/** Element ids already taken, per frame: the viewport and rest passes must never report an element twice. */
const seen = new Map<number, Set<string>>();
const axeRules = new Map<number, AxeRuleSlice[]>();
let axeStatus: AxeStage['status'] = 'pending';
let axeMsByPhase: Record<string, number> = {};
let viewportDone = false;
let coversPage = false;
let axeElements = 0;
let nativeDone = false;
let collectMs = 0;
let timer: ReturnType<typeof setTimeout> | null = null;

function axeStage(): AxeStage {
  const axeMs = Object.values(axeMsByPhase).reduce((a, b) => a + b, 0); // the two phases run one after the other
  return { status: axeStatus, frames: [...axeRules].map(([frameId, rules]) => ({ frameId, rules })), elementsChecked: axeElements, axeMs };
}

function coverage(): Coverage {
  if (nativeDone || (viewportDone && coversPage)) return 'full';
  return viewportDone ? 'viewport' : 'pending';
}

function post(): void {
  // The result is "partial" until both the scan and the accessibility stage have finished.
  const partial = !nativeDone || axeStatus === 'pending' || axeStatus === 'running';
  const result = { ...analyze([...frames.values()], partial, { config, scoring, collectMs, axe: axeStage() }), coverage: coverage() };
  (self as unknown as Worker).postMessage({ kind: 'result', result } satisfies FromWorker);
}

function schedule(): void {
  timer ??= setTimeout(() => {
    timer = null;
    post();
  }, PARTIAL_INTERVAL_MS);
}

function flush(): void {
  if (timer) clearTimeout(timer);
  timer = null;
  post();
}

self.onmessage = (ev: MessageEvent<ToWorker>) => {
  const msg = ev.data;
  switch (msg.kind) {
    case 'config':
      config = msg.config;
      scoring = msg.scoring;
      if (frames.size > 0) flush(); // re-score the scan already taken
      break;
    case 'reset':
      frames.clear();
      seen.clear();
      axeRules.clear();
      axeStatus = 'pending';
      axeMsByPhase = {};
      axeElements = 0;
      viewportDone = false;
      coversPage = false;
      nativeDone = false;
      collectMs = 0;
      if (timer) clearTimeout(timer);
      timer = null;
      break;
    case 'chunk': {
      const f = frames.get(msg.frameId) ?? {
        frameId: msg.frameId, origin: '', url: '', context: 'main' as const, viewport: { width: 0, height: 0 },
        documentScroll: { scrollWidth: 0, clientWidth: 0 }, closedShadowRootsScanned: 0, excludedSubtrees: 0, elements: [],
      };
      const ids = seen.get(msg.frameId) ?? new Set<string>();
      seen.set(msg.frameId, ids);
      for (const e of msg.elements) {
        if (ids.has(e.id)) continue;
        ids.add(e.id);
        f.elements.push(e);
      }
      if (msg.meta) {
        // Counts only grow: the viewport pass sees a subset of what the rest pass sees, and a rest pass that had nothing to do reports zeros.
        const { closedShadowRootsScanned, excludedSubtrees } = f;
        Object.assign(f, msg.meta);
        f.closedShadowRootsScanned = Math.max(closedShadowRootsScanned, msg.meta.closedShadowRootsScanned);
        f.excludedSubtrees = Math.max(excludedSubtrees, msg.meta.excludedSubtrees);
      }
      frames.set(msg.frameId, f);
      schedule();
      break;
    }
    case 'viewport-done':
      viewportDone = true;
      coversPage = msg.coversPage;
      flush();
      break;
    case 'finish':
      nativeDone = true;
      collectMs = msg.collectMs;
      flush();
      break;
    case 'axe/begin':
      axeStatus = 'running';
      flush();
      break;
    case 'axe/chunk':
      axeRules.set(msg.frameId, [...(axeRules.get(msg.frameId) ?? []), ...msg.rules]);
      if (msg.meta) {
        axeElements += msg.meta.elementsChecked;
        const key = msg.phase ?? 'all';
        axeMsByPhase[key] = Math.max(axeMsByPhase[key] ?? 0, msg.meta.axeMs); // frames run in parallel
      }
      schedule();
      break;
    case 'delta': {
      const f = frames.get(msg.frameId);
      if (!f) break; // a frame that was not part of the scan has nothing to be merged into
      const merged = mergeElements(f.elements, msg.delta);
      f.elements = merged.elements;
      seen.set(msg.frameId, new Set(merged.elements.map((e) => e.id)));
      f.documentScroll = msg.delta.documentScroll;
      f.viewport = msg.delta.viewport;
      const rules = axeRules.get(msg.frameId);
      if (rules) axeRules.set(msg.frameId, mergeAxe(rules, msg.delta.axe, merged.stale, merged.gone));
      flush();
      break;
    }
    case 'axe/finish':
      axeStatus = msg.unavailable ? 'unavailable' : 'done';
      flush();
      break;
  }
};
