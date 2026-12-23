import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { originToPattern } from '../../background/origin-pattern';
import { resolveConfig, resolveScoring } from '../../analyzers/settings';
import type { AuditReport } from '../../types/audit';
import { PORT_NAME, isWorkerToPanel, type PanelToWorker } from '../../types/messages';
import { HealthReportView } from './components/HealthReportView';
import { useLiveUpdates } from './live-updates';
import { PayloadReviewModal } from './components/PayloadReviewModal';
import { OriginPill, PermissionGate, type GateState } from './components/PermissionGate';
import { SettingsView, type SeenRule } from './components/SettingsView';
import { btnPrimary, btnSecondary, RefreshIcon, SettingsIcon } from './components/ui';
import { overlayStore } from './stores/overlay-store';
import { reviewStore } from './stores/review-store';
import { scanStore } from './stores/scan-store';
import { baselineStore } from './stores/baseline-store';
import { keyboardStore } from './stores/keyboard-store';
import { motionStore } from './stores/motion-store';
import { forcedColorsStore } from './stores/forced-colors-store';
import { listenersStore } from './stores/listeners-store';
import { statesStore } from './stores/states-store';
import type { StateTarget } from '../../types/states';
import { schemeSteps, schemeStore, viewportSteps, viewportStore, type EmulationStore, type EmulationStep } from './stores/emulation-store';
import { settingsStore } from './stores/settings-store';
import { resolveTarget, targetSource, watchActiveTab, type Target } from './target';

type Status = 'connecting' | 'connected' | 'disconnected';

/** Follows the DevTools theme when the panel runs inside DevTools, the system setting otherwise (a plain tab, the tests). */
function useTheme(): void {
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      const devtools = typeof chrome !== 'undefined' ? chrome.devtools?.panels?.themeName : undefined;
      const dark = devtools === 'dark' || (devtools !== 'default' && media.matches);
      document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    };
    apply();
    media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  }, []);
}

const STATUS_DOT: Record<Status, string> = { connecting: 'bg-warn-bar', connected: 'bg-ok-bar anim-pulse', disconnected: 'bg-err-bar' };

export function App() {
  useTheme();
  const [status, setStatus] = useState<Status>('connecting');
  const [gate, setGate] = useState<GateState>({ origin: null, granted: false, registered: false });
  const portRef = useRef<chrome.runtime.Port | null>(null);
  const tabIdRef = useRef(0);
  const scan = useSyncExternalStore(scanStore.subscribe, scanStore.getState);
  const overlay = useSyncExternalStore(overlayStore.subscribe, overlayStore.getState);
  const review = useSyncExternalStore(reviewStore.subscribe, reviewStore.getState);
  const settings = useSyncExternalStore(settingsStore.subscribe, settingsStore.getState);
  const [showSettings, setShowSettings] = useState(false);

  const send = useCallback((m: PanelToWorker) => portRef.current?.postMessage(m), []);
  // Sites whose frames the person just allowed: when the service worker confirms the registration, the page is scanned again.
  const frameRegistrations = useRef(new Set<string>());
  const startScanRef = useRef<() => void>(() => undefined);

  const startScan = useCallback(() => {
    overlayStore.clear(); // the elements may be gone after a rescan
    reviewStore.close();
    scanStore.begin(send, tabIdRef.current);
  }, [send]);
  /** Scans the page as it is now and resolves with the finished report (accessibility included), or null if the scan failed. */
  const scanToEnd = useCallback(
    () =>
      new Promise<AuditReport | null>((resolve) => {
        const unsubscribe = scanStore.subscribe(() => {
          const s = scanStore.getState();
          if (s.status === 'error' || s.status === 'idle') resolve(null); // idle: the panel moved to another page meanwhile
          else if (s.status === 'done' && (s.axe.status === 'done' || s.axe.status === 'unavailable') && s.result && !s.result.partial) resolve(s.result.report);
          else return;
          unsubscribe();
        });
        startScan();
      }),
    [startScan],
  );

  /** The permission request has to come straight from the click, so the store asks for it before anything else. After the run the page is scanned again as it really is. */
  const runEmulation = useCallback(
    (store: EmulationStore, steps: readonly EmulationStep[]) => {
      void store.run({ tabId: tabIdRef.current, send, requestPermission: () => chrome.permissions.request({ permissions: ['debugger'] }), scan: scanToEnd, steps }).then(() => startScan());
    },
    [send, scanToEnd, startScan],
  );
  const runStates = useCallback(
    (targets: StateTarget[]) => {
      void statesStore.run({ tabId: tabIdRef.current, send, requestPermission: () => chrome.permissions.request({ permissions: ['debugger'] }), input: targets });
    },
    [send],
  );
  const runKeyboard = useCallback(() => {
    void keyboardStore.run({ tabId: tabIdRef.current, send, requestPermission: () => chrome.permissions.request({ permissions: ['debugger'] }), input: null });
  }, [send]);
  const runMotion = useCallback(() => {
    void motionStore.run({ tabId: tabIdRef.current, send, requestPermission: () => chrome.permissions.request({ permissions: ['debugger'] }), input: null });
  }, [send]);
  const runForcedColors = useCallback(() => {
    void forcedColorsStore.run({ tabId: tabIdRef.current, send, requestPermission: () => chrome.permissions.request({ permissions: ['debugger'] }), input: null });
  }, [send]);
  const runListeners = useCallback(() => {
    void listenersStore.run({ tabId: tabIdRef.current, send, requestPermission: () => chrome.permissions.request({ permissions: ['debugger'] }), input: null });
  }, [send]);
  const runViews = useMemo(
    () => ({ sizes: () => runEmulation(viewportStore, viewportSteps), schemes: () => runEmulation(schemeStore, schemeSteps), states: runStates, keyboard: runKeyboard, motion: runMotion, forcedColors: runForcedColors, listeners: runListeners }),
    [runEmulation, runStates, runKeyboard, runMotion, runForcedColors, runListeners],
  );

  useEffect(() => {
    startScanRef.current = startScan;
  }, [startScan]);

  /** permissions.request must run straight from the click, so it comes first; the browser shows its own prompt for a new site. */
  const includeFrame = useCallback(
    async (origin: string): Promise<boolean> => {
      const pattern = originToPattern(origin);
      if (!pattern || !(await chrome.permissions.request({ origins: [pattern] }))) return false;
      frameRegistrations.current.add(origin);
      send({ kind: 'permission/register', tabId: tabIdRef.current, origin });
      return true;
    },
    [send],
  );

  useEffect(() => {
    const source = targetSource();
    const port = chrome.runtime.connect({ name: PORT_NAME });
    portRef.current = port;
    port.onMessage.addListener((raw: unknown) => {
      if (!isWorkerToPanel(raw)) return; // unknown messages are dropped
      switch (raw.kind) {
        case 'pong':
          setStatus('connected');
          break;
        case 'permission/status':
          if (frameRegistrations.current.delete(raw.origin)) {
            if (raw.registered) startScanRef.current();
            break;
          }
          setGate({ origin: raw.origin, granted: raw.granted, registered: raw.registered });
          break;
        case 'cdp/state':
          viewportStore.onCdpState(raw);
          schemeStore.onCdpState(raw);
          statesStore.onMessage(raw);
          keyboardStore.onMessage(raw);
          motionStore.onMessage(raw);
          forcedColorsStore.onMessage(raw);
          listenersStore.onMessage(raw);
          break;
        case 'cdp/states':
          statesStore.onMessage(raw);
          break;
        case 'cdp/keyboard':
          keyboardStore.onMessage(raw);
          break;
        case 'cdp/motion':
          motionStore.onMessage(raw);
          break;
        case 'cdp/forced-colors':
          forcedColorsStore.onMessage(raw);
          break;
        case 'cdp/listeners':
          listenersStore.onMessage(raw);
          break;
        case 'live/delta':
          scanStore.onDelta(raw);
          break;
        case 'live/busy':
          scanStore.onBusy(raw.watchId);
          break;
        case 'scan/chunk':
          scanStore.onChunk(raw);
          break;
        case 'axe/chunk':
          scanStore.onAxeChunk(raw);
          break;
        case 'error':
          if (raw.requestId) scanStore.fail(raw.message, raw.requestId);
          else setGate((g) => ({ ...g, error: raw.message }));
          break;
        default:
          break;
      }
    });
    port.onDisconnect.addListener(() => setStatus('disconnected'));

    // The target is fixed in DevTools and in the tests; in the side panel it follows the active tab and page.
    let current: Target | null = null;
    let disposed = false;
    const refresh = async () => {
      const next = await resolveTarget(source);
      if (disposed || !next) return;
      if (current && current.tabId === next.tabId && current.origin === next.origin && current.needsActivation === next.needsActivation) return;
      const first = current === null;
      current = next;
      // Another tab or site: nothing from the previous one may stay on screen or on that page.
      overlayStore.clear();
      reviewStore.close();
      scanStore.reset();
      schemeStore.reset();
      statesStore.reset();
      keyboardStore.reset();
      motionStore.reset();
      forcedColorsStore.reset();
      listenersStore.reset();
      viewportStore.reset(); // stops a run of either kind that was in progress; it puts the old page back by itself
      overlayStore.bind((m) => port.postMessage(m), next.tabId);
      tabIdRef.current = next.tabId;
      setGate({ origin: next.origin, granted: false, registered: false, needsActivation: next.needsActivation });
      if (first) port.postMessage({ kind: 'ping', tabId: next.tabId } satisfies PanelToWorker);
      if (next.origin) port.postMessage({ kind: 'permission/check', tabId: next.tabId, origin: next.origin } satisfies PanelToWorker);
    };
    void refresh();
    const unwatch = source === 'sidepanel' ? watchActiveTab(() => void refresh()) : () => undefined;
    return () => {
      disposed = true;
      unwatch();
      overlayStore.clear(); // never leave an outline on the page after the panel goes away
      port.disconnect();
    };
  }, []);

  useEffect(() => void settingsStore.load(), []);
  useEffect(() => void baselineStore.load(), []);
  useEffect(() => scanStore.setConfig(resolveConfig(settings), resolveScoring(settings)), [settings]);

  const ready = gate.granted && gate.registered;
  const currentTab = useCallback(() => tabIdRef.current, []);
  useLiveUpdates({ ready, enabled: settings.manualOnly !== true, debounceMs: resolveConfig(settings).mutationDebounceMs, tabId: currentTab, send });
  const report = scan.result?.report;
  const seenRules: SeenRule[] = [];
  if (report) {
    for (const i of [...report.criticalIssues, ...report.issues, ...report.needsReview]) {
      if (i.ruleId.startsWith('axe/') && !seenRules.some((r) => r.id === i.ruleId)) seenRules.push({ id: i.ruleId, label: i.title });
    }
  }
  const scanning = scan.status === 'scanning';

  return (
    <main className="relative flex h-full min-w-[320px] flex-col bg-panel font-sans text-base text-fg">
      <header className="z-20 flex flex-col gap-2 border-b border-line bg-glass px-4 pb-2 pt-3 backdrop-blur">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <img src="/icons/icon-48.png" alt="" width={30} height={30} className="h-[30px] w-[30px] shrink-0 rounded-lg shadow-[0_2px_10px_var(--accent-glow)]" />
            <div className="flex min-w-0 items-center gap-2">
              <h1 className="text-md font-bold leading-tight tracking-tight">SDE-Deslop</h1>
              {/* Connection state is a dot with a tooltip; the words are for screen readers and tests only. */}
              <span className="inline-flex" data-testid="sw-status" title={`Service worker: ${status}`}>
                <span className={`h-[7px] w-[7px] shrink-0 rounded-full ${STATUS_DOT[status]}`} aria-hidden="true" />
                <span className="sr-only">Service worker: {status}</span>
              </span>
            </div>
          </div>
          <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowSettings((v) => !v)}
                aria-pressed={showSettings}
                aria-label="Settings"
                title="Settings"
                data-testid="settings-toggle"
                className={`inline-flex h-8 w-8 items-center justify-center rounded-lg border transition ${showSettings ? 'border-accent bg-accent text-accent-fg' : 'border-line-strong bg-surface text-fg-2 hover:border-accent-line hover:text-fg'}`}
              >
                <SettingsIcon size={15} />
              </button>
          {ready && (
            <>
              {overlay.activeKey && (
                <button type="button" onClick={() => overlayStore.clear()} className={btnSecondary} data-testid="clear-highlight">
                  Clear highlight
                </button>
              )}
              <button
                type="button"
                disabled={scanning}
                onClick={startScan}
                className={btnPrimary}
              >
                <RefreshIcon size={14} className={scanning ? 'animate-spin' : ''} />
                {scanning ? 'Scanning…' : scan.status === 'idle' ? 'Scan page' : 'Rescan'}
              </button>
            </>
          )}
          </div>
        </div>
        {ready && gate.origin && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-fg-2">
            <OriginPill origin={gate.origin} />
          </div>
        )}
      </header>

      {scanning && (
        <div className="h-[3px] w-full overflow-hidden bg-line" aria-hidden="true">
          <div className="anim-indeterminate h-full w-1/2 bg-gradient-to-r from-[#b45309] to-[#f59e0b]" />
        </div>
      )}

      {showSettings && (
        <SettingsView
          settings={settings}
          seenRules={seenRules}
          onRuleEnabled={settingsStore.setRuleEnabled}
          onThreshold={settingsStore.setThreshold}
          onCapsEnabled={settingsStore.setCapsEnabled}
          onCap={settingsStore.setCap}
          onLiveUpdates={settingsStore.setLiveUpdates}
          onDebounce={settingsStore.setDebounce}
          discovered={report?.discovered ?? null}
          onTokens={settingsStore.setTokens}
          onReset={settingsStore.reset}
          onClose={() => setShowSettings(false)}
        />
      )}
      {/* Kept mounted while settings are open, so the tab you were on is still there when you come back. */}
      <div className={`${showSettings ? 'hidden' : 'flex'} min-h-0 flex-1 flex-col`}>
        {ready ? (
          <HealthReportView scan={scan} onIncludeFrame={includeFrame} onRunViews={runViews} liveUpdates={settings.manualOnly !== true} />
        ) : (
          <div className="thin-scroll flex flex-1 flex-col overflow-y-auto p-4">
            <PermissionGate state={gate} onRegister={(origin) => send({ kind: 'permission/register', tabId: tabIdRef.current, origin })} />
          </div>
        )}
      </div>
      {review.draft && <PayloadReviewModal draft={review.draft} onClose={reviewStore.close} />}
    </main>
  );
}
