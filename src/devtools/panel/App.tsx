import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { PORT_NAME, isWorkerToPanel, type PanelToWorker } from '../../types/messages';
import { HealthReportView } from './components/HealthReportView';
import { PayloadReviewModal } from './components/PayloadReviewModal';
import { PermissionGate, type GateState } from './components/PermissionGate';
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

export function App() {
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

  return (
    <main className="space-y-3 p-4 font-sans text-sm">
      <h1 className="text-base font-semibold">SDE-Deslop</h1>
      <p className="text-neutral-600" data-testid="sw-status">Service worker: {status}</p>
      <PermissionGate state={gate} onRegister={(origin) => send({ kind: 'permission/register', tabId: inspectedTabId(), origin })} />
      {gate.granted && gate.registered && (
        <>
          <button
            type="button"
            disabled={scan.status === 'scanning'}
            onClick={() => {
              overlayStore.clear(); // the elements may be gone after a rescan
              reviewStore.close();
              scanStore.begin(send, inspectedTabId());
            }}
            className="rounded bg-neutral-900 px-3 py-1.5 text-white hover:bg-neutral-700 disabled:opacity-50"
          >
            {scan.status === 'scanning' ? 'Scanning…' : scan.status === 'idle' ? 'Scan page' : 'Rescan'}
          </button>
          {overlay.activeKey && (
            <button type="button" onClick={() => overlayStore.clear()} className="ml-2 rounded border border-neutral-300 px-3 py-1.5 hover:bg-neutral-100" data-testid="clear-highlight">
              Clear highlight
            </button>
          )}
          <HealthReportView scan={scan} />
        </>
      )}
      {review.draft && <PayloadReviewModal draft={review.draft} onClose={reviewStore.close} />}
    </main>
  );
}
