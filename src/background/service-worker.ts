import contentScript from '../content/index.ts?script';
import { PORT_NAME, isContentToWorker, isPanelToWorker, type PanelToWorker, type PhaseInfo, type WorkerToContent, type WorkerToPanel } from '../types/messages';
import { CdpError, createCdpManager, type DebuggerApi } from './cdp';
import { walkKeyboard } from './cdp-keyboard';
import { probeMotion } from './cdp-motion';
import { probeForcedColors } from './cdp-forced-colors';
import { probeListeners } from './cdp-listeners';
import { probeStates } from './cdp-states';
import { originToPattern, scriptIdForPattern } from './origin-pattern';

// The service worker sleeps. Only the requestId -> panel port routing below is kept in memory; it
// lives as long as the panel's port does, and a fresh connection rebuilds it.
const scanPorts = new Map<string, chrome.runtime.Port>();
// Where to send what a watched page reports, by watch id.
const watchPorts = new Map<string, { port: chrome.runtime.Port; tabId: number }>();

// Debugger sessions belong to the panel that asked for them: when that panel's port goes away, so do they.
const cdpOwner = new Map<number, chrome.runtime.Port>();
// `chrome.debugger` exists only once the optional permission has been granted, so it is looked up each time it is needed.
const debuggerApi = (): DebuggerApi | undefined => (chrome as { debugger?: DebuggerApi }).debugger;
const notifyOwner = (tabId: number, msg: WorkerToPanel) => {
  try {
    cdpOwner.get(tabId)?.postMessage(msg);
  } catch {
    // the panel went away
  }
};
let cdpManager: ReturnType<typeof createCdpManager> | null = null;
function cdp(): ReturnType<typeof createCdpManager> {
  // Created once `chrome.debugger` is there, so its onDetach listener is registered. A worker that restarts has no sessions to remember.
  cdpManager ??= createCdpManager(debuggerApi(), {
    onDetached: (tabId, reason) => {
      notifyOwner(tabId, { kind: 'cdp/state', tabId, state: 'detached', message: reason === 'canceled_by_user' ? 'Debugging was cancelled from the browser bar.' : `The debugger session ended (${reason}).` });
      cdpOwner.delete(tabId);
    },
  });
  return cdpManager;
}

async function emulate(msg: Extract<PanelToWorker, { kind: 'cdp/emulate' | 'cdp/scheme' }>, port: chrome.runtime.Port): Promise<WorkerToPanel> {
  if (!debuggerApi()) return { kind: 'cdp/state', tabId: msg.tabId, state: 'failed', failure: 'permission', message: 'The debugger permission has not been granted.' };
  cdpOwner.set(msg.tabId, port);
  try {
    if (msg.kind === 'cdp/emulate') await cdp().emulate(msg.tabId, msg.preset);
    else await cdp().setColorScheme(msg.tabId, msg.scheme);
    return { kind: 'cdp/state', tabId: msg.tabId, state: 'applied', presetId: msg.kind === 'cdp/emulate' ? msg.preset.id : msg.scheme };
  } catch (e) {
    cdpOwner.delete(msg.tabId);
    const failure = e instanceof CdpError ? e.failure : 'error';
    return { kind: 'cdp/state', tabId: msg.tabId, state: 'failed', failure, message: e instanceof Error ? e.message : String(e) };
  }
}

async function probe(msg: Extract<PanelToWorker, { kind: 'cdp/probe-states' }>, port: chrome.runtime.Port): Promise<WorkerToPanel> {
  if (!debuggerApi()) return { kind: 'cdp/state', tabId: msg.tabId, state: 'failed', failure: 'permission', message: 'The debugger permission has not been granted.' };
  cdpOwner.set(msg.tabId, port);
  try {
    const result = await cdp().withSession(msg.tabId, (send) => probeStates(send, msg.targets));
    return { kind: 'cdp/states', tabId: msg.tabId, result };
  } catch (e) {
    const failure = e instanceof CdpError ? e.failure : 'error';
    return { kind: 'cdp/state', tabId: msg.tabId, state: 'failed', failure, message: e instanceof Error ? e.message : String(e) };
  } finally {
    if (!cdp().isOpen(msg.tabId)) cdpOwner.delete(msg.tabId);
  }
}

async function walk(msg: Extract<PanelToWorker, { kind: 'cdp/walk-keyboard' }>, port: chrome.runtime.Port): Promise<WorkerToPanel> {
  if (!debuggerApi()) return { kind: 'cdp/state', tabId: msg.tabId, state: 'failed', failure: 'permission', message: 'The debugger permission has not been granted.' };
  cdpOwner.set(msg.tabId, port);
  try {
    const result = await cdp().withSession(msg.tabId, (send) => walkKeyboard(send));
    return { kind: 'cdp/keyboard', tabId: msg.tabId, result };
  } catch (e) {
    const failure = e instanceof CdpError ? e.failure : 'error';
    return { kind: 'cdp/state', tabId: msg.tabId, state: 'failed', failure, message: e instanceof Error ? e.message : String(e) };
  } finally {
    if (!cdp().isOpen(msg.tabId)) cdpOwner.delete(msg.tabId);
  }
}

async function motion(msg: Extract<PanelToWorker, { kind: 'cdp/probe-motion' }>, port: chrome.runtime.Port): Promise<WorkerToPanel> {
  if (!debuggerApi()) return { kind: 'cdp/state', tabId: msg.tabId, state: 'failed', failure: 'permission', message: 'The debugger permission has not been granted.' };
  cdpOwner.set(msg.tabId, port);
  try {
    const result = await cdp().withSession(msg.tabId, (send) => probeMotion(send));
    return { kind: 'cdp/motion', tabId: msg.tabId, result };
  } catch (e) {
    const failure = e instanceof CdpError ? e.failure : 'error';
    return { kind: 'cdp/state', tabId: msg.tabId, state: 'failed', failure, message: e instanceof Error ? e.message : String(e) };
  } finally {
    if (!cdp().isOpen(msg.tabId)) cdpOwner.delete(msg.tabId);
  }
}

async function forcedColors(msg: Extract<PanelToWorker, { kind: 'cdp/probe-forced-colors' }>, port: chrome.runtime.Port): Promise<WorkerToPanel> {
  if (!debuggerApi()) return { kind: 'cdp/state', tabId: msg.tabId, state: 'failed', failure: 'permission', message: 'The debugger permission has not been granted.' };
  cdpOwner.set(msg.tabId, port);
  try {
    const result = await cdp().withSession(msg.tabId, (send) => probeForcedColors(send));
    return { kind: 'cdp/forced-colors', tabId: msg.tabId, result };
  } catch (e) {
    const failure = e instanceof CdpError ? e.failure : 'error';
    return { kind: 'cdp/state', tabId: msg.tabId, state: 'failed', failure, message: e instanceof Error ? e.message : String(e) };
  } finally {
    if (!cdp().isOpen(msg.tabId)) cdpOwner.delete(msg.tabId);
  }
}

async function listeners(msg: Extract<PanelToWorker, { kind: 'cdp/probe-listeners' }>, port: chrome.runtime.Port): Promise<WorkerToPanel> {
  if (!debuggerApi()) return { kind: 'cdp/state', tabId: msg.tabId, state: 'failed', failure: 'permission', message: 'The debugger permission has not been granted.' };
  cdpOwner.set(msg.tabId, port);
  try {
    const result = await cdp().withSession(msg.tabId, (send) => probeListeners(send));
    return { kind: 'cdp/listeners', tabId: msg.tabId, result };
  } catch (e) {
    const failure = e instanceof CdpError ? e.failure : 'error';
    return { kind: 'cdp/state', tabId: msg.tabId, state: 'failed', failure, message: e instanceof Error ? e.message : String(e) };
  } finally {
    if (!cdp().isOpen(msg.tabId)) cdpOwner.delete(msg.tabId);
  }
}

async function releaseTab(tabId: number): Promise<WorkerToPanel> {
  if (debuggerApi()) await cdp().release(tabId);
  cdpOwner.delete(tabId);
  return { kind: 'cdp/state', tabId, state: 'released' };
}

async function isGranted(pattern: string): Promise<boolean> {
  return chrome.permissions.contains({ origins: [pattern] });
}

async function isRegistered(id: string): Promise<boolean> {
  const found = await chrome.scripting.getRegisteredContentScripts({ ids: [id] });
  return found.length > 0;
}

async function permissionStatus(origin: string): Promise<WorkerToPanel> {
  const pattern = originToPattern(origin);
  if (!pattern) return { kind: 'error', message: `Unsupported origin: ${origin}` };
  const granted = await isGranted(pattern);
  const registered = granted && (await isRegistered(scriptIdForPattern(pattern)));
  return { kind: 'permission/status', origin, granted, registered };
}

/** Register the dynamic content script for a granted origin and inject it into the open tab. */
async function registerOrigin(tabId: number, origin: string): Promise<WorkerToPanel> {
  const pattern = originToPattern(origin);
  if (!pattern) return { kind: 'error', message: `Unsupported origin: ${origin}` };
  if (!(await isGranted(pattern))) return { kind: 'error', message: `Host access not granted for ${pattern}` };

  const id = scriptIdForPattern(pattern);
  if (!(await isRegistered(id))) {
    await chrome.scripting.registerContentScripts([
      { id, matches: [pattern], js: [contentScript], allFrames: true, persistAcrossSessions: true, runAt: 'document_idle' },
    ]);
  }
  // Registration only affects future loads; inject into the current page too (the script guards against doubles).
  const injected = await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, files: [contentScript] });
  // The content script loads its real module asynchronously. Wait until every frame it went into is listening, so a scan that follows reaches them.
  await Promise.all(injected.map((r) => r.frameId).filter((id) => id !== undefined).map((id) => waitUntilListening(tabId, id)));
  return permissionStatus(origin);
}

async function waitUntilListening(tabId: number, frameId: number): Promise<void> {
  for (let attempt = 0; attempt <= FRAME_READY_TRIES; attempt++) {
    try {
      if ((await chrome.tabs.sendMessage(tabId, { kind: 'content/ping' } satisfies WorkerToContent, { frameId })) === true) return;
    } catch {
      // not listening yet
    }
    await new Promise<void>((r) => setTimeout(r, FRAME_READY_MS));
  }
}

// Clicking the toolbar icon opens the side panel (and, being a toolbar click, grants `activeTab` for that tab so the panel can see its address).
// An explicit click handler rather than `openPanelOnActionClick`, which some Chromium builds ignore when the icon is clicked from the extensions menu.
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false }).catch(() => undefined);
chrome.action.onClicked.addListener((tab) => {
  if (tab.id === undefined) return;
  chrome.sidePanel.open({ tabId: tab.id }).catch(() => undefined); // must be called straight from the click (a user gesture)
});

const FRAME_READY_TRIES = 30;
const FRAME_READY_MS = 100;
const NO_RECEIVER = /Receiving end does not exist/i;
const RECEIVER_RETRIES = 10;
const RECEIVER_RETRY_MS = 150;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function startRequest(port: chrome.runtime.Port, tabId: number, requestId: string, kind: 'scan/request' | 'axe/request', info: PhaseInfo): Promise<WorkerToPanel | null> {
  scanPorts.set(requestId, port);
  // The CRXJS loader imports the real content module asynchronously, so right after injection or a
  // navigation the listener may not exist yet. Retry briefly before declaring the page uninstrumented.
  for (let attempt = 0; attempt <= RECEIVER_RETRIES; attempt++) {
    try {
      // Without a frameId the message reaches every frame's content script.
      await chrome.tabs.sendMessage(tabId, { kind, requestId, ...(info.phase ? { phase: info.phase } : {}), ...(info.sessionId !== undefined ? { sessionId: info.sessionId } : {}) });
      return null;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (!NO_RECEIVER.test(msg)) return null; // "port closed before a response" is expected: content scripts reply with their own messages
      if (attempt < RECEIVER_RETRIES) await sleep(RECEIVER_RETRY_MS);
    }
  }
  scanPorts.delete(requestId);
  return { kind: 'error', requestId, message: 'The page is not instrumented yet. Grant access and reload the page.' };
}

/** Highlight and clear go to every frame; each frame draws only the elements it knows. No reply is expected. */
async function forwardToFrames(tabId: number, msg: WorkerToContent): Promise<WorkerToPanel | null> {
  try {
    await chrome.tabs.sendMessage(tabId, msg);
  } catch (e) {
    const text = e instanceof Error ? e.message : String(e);
    if (NO_RECEIVER.test(text)) return { kind: 'error', message: 'The page is not instrumented yet. Grant access and reload the page.' };
    // "message port closed before a response" is expected: nothing replies.
  }
  return null;
}

async function handle(msg: PanelToWorker, port: chrome.runtime.Port): Promise<WorkerToPanel | null> {
  switch (msg.kind) {
    case 'ping':
      return { kind: 'pong', at: Date.now() };
    case 'permission/check':
      return permissionStatus(msg.origin);
    case 'permission/register':
      return registerOrigin(msg.tabId, msg.origin);
    case 'scan/start':
      return startRequest(port, msg.tabId, msg.requestId, 'scan/request', msg);
    case 'axe/start':
      return startRequest(port, msg.tabId, msg.requestId, 'axe/request', msg);
    case 'overlay/highlight':
      return forwardToFrames(msg.tabId, { kind: 'overlay/highlight', items: msg.items, scroll: msg.scroll });
    case 'overlay/clear':
      return forwardToFrames(msg.tabId, { kind: 'overlay/clear' });
    case 'cdp/emulate':
    case 'cdp/scheme':
      return emulate(msg, port);
    case 'cdp/probe-states':
      return probe(msg, port);
    case 'cdp/walk-keyboard':
      return walk(msg, port);
    case 'cdp/probe-motion':
      return motion(msg, port);
    case 'cdp/probe-forced-colors':
      return forcedColors(msg, port);
    case 'cdp/probe-listeners':
      return listeners(msg, port);
    case 'cdp/release':
      return releaseTab(msg.tabId);
    case 'watch/start':
      watchPorts.set(msg.watchId, { port, tabId: msg.tabId });
      return forwardToFrames(msg.tabId, { kind: 'watch/start', watchId: msg.watchId, debounceMs: msg.debounceMs, axe: msg.axe });
    case 'watch/stop':
      for (const [id, w] of watchPorts) if (w.port === port) watchPorts.delete(id);
      return forwardToFrames(msg.tabId, { kind: 'watch/stop' });
  }
}

/** A panel went away without saying so: tell the pages it was watching, unless another panel still watches them. */
function stopWatchingFor(port: chrome.runtime.Port): void {
  for (const [id, w] of [...watchPorts]) {
    if (w.port !== port) continue;
    watchPorts.delete(id);
    if (![...watchPorts.values()].some((other) => other.tabId === w.tabId)) void forwardToFrames(w.tabId, { kind: 'watch/stop' });
  }
}

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== PORT_NAME) return;
  port.onDisconnect.addListener(() => {
    for (const [id, p] of scanPorts) if (p === port) scanPorts.delete(id);
    stopWatchingFor(port);
    for (const [tabId, p] of [...cdpOwner]) if (p === port) void releaseTab(tabId); // never leave a tab resized or being debugged
  });
  port.onMessage.addListener((raw: unknown) => {
    if (!isPanelToWorker(raw)) return; // unknown messages are dropped
    handle(raw, port)
      .then((reply) => {
        if (reply) port.postMessage(reply);
      })
      .catch((e: unknown) => {
        port.postMessage({ kind: 'error', message: e instanceof Error ? e.message : String(e) } satisfies WorkerToPanel);
      });
  });
});

// Content scripts report with runtime.sendMessage; stamp the real frameId and forward to the panel.
chrome.runtime.onMessage.addListener((raw: unknown, sender) => {
  if (!isContentToWorker(raw)) return;
  if (raw.kind === 'live/delta' || raw.kind === 'live/busy') {
    const frameId = sender.frameId ?? 0;
    try {
      watchPorts.get(raw.watchId)?.port.postMessage(
        (raw.kind === 'live/busy' ? raw : { ...raw, frameId, delta: { ...raw.delta, elements: raw.delta.elements.map((e) => ({ ...e, frameId })) } }) satisfies WorkerToPanel,
      );
    } catch {
      watchPorts.delete(raw.watchId); // panel went away
    }
    return;
  }
  if (raw.kind !== 'scan/chunk' && raw.kind !== 'axe/chunk') return;
  const port = scanPorts.get(raw.requestId);
  if (!port) return;
  const frameId = sender.frameId ?? 0;
  try {
    if (raw.kind === 'axe/chunk') {
      port.postMessage({ ...raw, frameId } satisfies WorkerToPanel);
      return;
    }
    port.postMessage({
      kind: 'scan/chunk',
      requestId: raw.requestId,
      frameId,
      elements: raw.elements.map((e) => ({ ...e, frameId })),
      done: raw.done,
      ...(raw.meta ? { meta: raw.meta } : {}),
    } satisfies WorkerToPanel);
  } catch {
    scanPorts.delete(raw.requestId); // panel went away
  }
});
