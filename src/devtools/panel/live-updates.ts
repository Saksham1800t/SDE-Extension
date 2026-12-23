// Keeps the page watched while its report is on screen (PLAN §9.3): starts and stops the watching, and keeps the worker awake for it.
import { useEffect, useSyncExternalStore } from 'react';
import type { PanelToWorker } from '../../types/messages';
import { schemeStore, viewportStore } from './stores/emulation-store';
import { forcedColorsStore } from './stores/forced-colors-store';
import { keyboardStore } from './stores/keyboard-store';
import { listenersStore } from './stores/listeners-store';
import { motionStore } from './stores/motion-store';
import { scanStore } from './stores/scan-store';
import { statesStore } from './stores/states-store';

/** The worker sleeps after 30 seconds without a message, and what the page reports would then have nowhere to go. */
const KEEP_AWAKE_MS = 20_000;

/** The checks that drive the page themselves. What they make the page do is not a change to report. */
const RUNNERS = [viewportStore, schemeStore, statesStore, keyboardStore, motionStore, forcedColorsStore, listenersStore];

const subscribeRuns = (onChange: () => void) => {
  const stops = RUNNERS.map((s) => s.subscribe(onChange));
  return () => stops.forEach((stop) => stop());
};
const anyRunning = () => RUNNERS.some((s) => s.getState().status === 'running');

export interface LiveOptions {
  /** The page can be scanned: access is granted and the content script is registered. */
  ready: boolean;
  /** The person has live updates switched on. */
  enabled: boolean;
  debounceMs: number;
  tabId: () => number;
  send: (m: PanelToWorker) => void;
}

export function useLiveUpdates({ ready, enabled, debounceMs, tabId, send }: LiveOptions): void {
  const scan = useSyncExternalStore(scanStore.subscribe, scanStore.getState);
  const busy = useSyncExternalStore(subscribeRuns, anyRunning);
  const finished = scan.status === 'done' && (scan.axe.status === 'done' || scan.axe.status === 'unavailable');
  const watchId = ready && enabled && finished && !busy && !scan.live.paused ? scan.requestId : null;
  const axe = scan.axe.status === 'done';

  useEffect(() => {
    if (!watchId) return;
    const tab = tabId();
    send({ kind: 'watch/start', tabId: tab, watchId, debounceMs, axe });
    const beat = setInterval(() => send({ kind: 'ping', tabId: tab }), KEEP_AWAKE_MS);
    return () => {
      clearInterval(beat);
      // A new scan of the same page starts its own watching; stopping now would cut it off just after it began.
      const next = scanStore.getState().requestId;
      if (next === watchId || next === null) send({ kind: 'watch/stop', tabId: tab });
    };
  }, [watchId, debounceMs, axe, tabId, send]);
}
