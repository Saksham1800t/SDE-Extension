import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { PORT_NAME, isWorkerToPanel, type PanelToWorker } from '../../types/messages';
import { HealthReportView } from './components/HealthReportView';
import { PayloadReviewModal } from './components/PayloadReviewModal';
import { OriginPill, PermissionGate, type GateState } from './components/PermissionGate';
import { btnPrimary, btnSecondary, RefreshIcon } from './components/ui';
import { overlayStore } from './stores/overlay-store';
import { reviewStore } from './stores/review-store';
import { scanStore } from './stores/scan-store';

type Status = 'connecting' | 'connected' | 'disconnected';

/** Panel runs inside DevTools; the e2e harness opens it as a plain tab with ?tabId=&origin=. */
function inspectedTabId(): number {
  const fromQuery = new URLSearchParams(location.search).get('tabId');
  return fromQuery ? Number(fromQuery) : chrome.devtools.inspectedWindow.tabId;
}

function inspectedOrigin(): Promise<string | null> {
  const fromQuery = new URLSearchParams(location.search).get('origin');
  if (fromQuery) return Promise.resolve(fromQuery);
  return new Promise((resolve) => {
    // The only eval in the extension: DevTools runs this fixed, read-only literal in the inspected page to learn
    // which site is open (before access is granted the panel cannot ask the tabs API). outbound-guard.test.ts pins it.
    chrome.devtools.inspectedWindow.eval('location.origin', (result: unknown, exc?: unknown) => {
      resolve(!exc && typeof result === 'string' ? result : null);
    });
  });
}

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
  const scan = useSyncExternalStore(scanStore.subscribe, scanStore.getState);
  const overlay = useSyncExternalStore(overlayStore.subscribe, overlayStore.getState);
  const review = useSyncExternalStore(reviewStore.subscribe, reviewStore.getState);

  const send = useCallback((m: PanelToWorker) => portRef.current?.postMessage(m), []);

  useEffect(() => {
    const tabId = inspectedTabId();
    const port = chrome.runtime.connect({ name: PORT_NAME });
    portRef.current = port;
    overlayStore.bind((m) => port.postMessage(m), tabId);
    port.onMessage.addListener((raw: unknown) => {
      if (!isWorkerToPanel(raw)) return; // unknown messages are dropped
      switch (raw.kind) {
        case 'pong':
          setStatus('connected');
          break;
        case 'permission/status':
          setGate({ origin: raw.origin, granted: raw.granted, registered: raw.registered });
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
    port.postMessage({ kind: 'ping', tabId } satisfies PanelToWorker);
    void inspectedOrigin().then((origin) => {
      setGate((g) => ({ ...g, origin }));
      if (origin) port.postMessage({ kind: 'permission/check', tabId, origin } satisfies PanelToWorker);
    });
    return () => {
      overlayStore.clear(); // never leave an outline on the page after the panel goes away
      port.disconnect();
    };
  }, []);

  const ready = gate.granted && gate.registered;
  const scanning = scan.status === 'scanning';

  return (
    <main className="relative flex h-full min-w-[320px] flex-col bg-panel font-sans text-base text-fg">
      <header className="z-20 flex flex-col gap-2 border-b border-line bg-glass px-4 pb-2 pt-3 backdrop-blur">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <img src="/icons/icon-48.png" alt="" width={30} height={30} className="h-[30px] w-[30px] shrink-0 rounded-lg shadow-[0_2px_10px_var(--accent-glow)]" />
            <div className="min-w-0">
              <h1 className="text-md font-bold leading-tight tracking-tight">SDE-Deslop</h1>
              <p className="inline-flex items-center gap-1.5 text-xs text-fg-2" data-testid="sw-status">
                <span className={`h-[7px] w-[7px] shrink-0 rounded-full ${STATUS_DOT[status]}`} aria-hidden="true" />
                Service worker: {status}
              </p>
            </div>
          </div>
          {ready && (
            <div className="flex items-center gap-2">
              {overlay.activeKey && (
                <button type="button" onClick={() => overlayStore.clear()} className={btnSecondary} data-testid="clear-highlight">
                  Clear highlight
                </button>
              )}
              <button
                type="button"
                disabled={scanning}
                onClick={() => {
                  overlayStore.clear(); // the elements may be gone after a rescan
                  reviewStore.close();
                  scanStore.begin(send, inspectedTabId());
                }}
                className={btnPrimary}
              >
                <RefreshIcon size={14} className={scanning ? 'animate-spin' : ''} />
                {scanning ? 'Scanning…' : scan.status === 'idle' ? 'Scan page' : 'Rescan'}
              </button>
            </div>
          )}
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

      {ready ? (
        <HealthReportView scan={scan} />
      ) : (
        <div className="thin-scroll flex flex-1 flex-col overflow-y-auto p-4">
          <PermissionGate state={gate} onRegister={(origin) => send({ kind: 'permission/register', tabId: inspectedTabId(), origin })} />
        </div>
      )}
      {review.draft && <PayloadReviewModal draft={review.draft} onClose={reviewStore.close} />}
    </main>
  );
}
