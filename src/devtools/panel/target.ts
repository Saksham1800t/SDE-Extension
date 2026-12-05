// Which tab the panel audits. The same panel page runs in three places:
//   'query'     a plain tab opened by the e2e harness (?tabId=&origin=)
//   'devtools'  the DevTools panel: the inspected window is the target
//   'sidepanel' the browser side panel: the active tab is the target, and it can change while the panel stays open
import { originToPattern } from '../../background/origin-pattern';

export type TargetSource = 'query' | 'devtools' | 'sidepanel';

export interface Target {
  tabId: number;
  /** Null when the page cannot be audited or its address is not visible yet (see `needsActivation`). */
  origin: string | null;
  /** Side panel only: Chrome hides a tab's address until the toolbar icon is clicked on it (the `activeTab` grant). */
  needsActivation: boolean;
}

export function targetSource(): TargetSource {
  if (new URLSearchParams(location.search).get('tabId')) return 'query';
  return chrome.devtools?.inspectedWindow ? 'devtools' : 'sidepanel';
}

function devtoolsOrigin(): Promise<string | null> {
  return new Promise((resolve) => {
    // The only eval in the extension: DevTools runs this fixed, read-only literal in the inspected page to learn
    // which site is open (before access is granted the panel cannot ask the tabs API). outbound-guard.test.ts pins it.
    chrome.devtools.inspectedWindow.eval('location.origin', (result: unknown, exc?: unknown) => {
      resolve(!exc && typeof result === 'string' ? result : null);
    });
  });
}

function originOf(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const origin = new URL(url).origin;
    return originToPattern(origin) ? origin : null; // only http and https can be audited
  } catch {
    return null;
  }
}

export async function resolveTarget(source: TargetSource): Promise<Target | null> {
  if (source === 'query') {
    const q = new URLSearchParams(location.search);
    return { tabId: Number(q.get('tabId')), origin: q.get('origin'), needsActivation: false };
  }
  if (source === 'devtools') {
    return { tabId: chrome.devtools.inspectedWindow.tabId, origin: await devtoolsOrigin(), needsActivation: false };
  }
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (tab?.id === undefined) return null;
  return { tabId: tab.id, origin: originOf(tab.url), needsActivation: tab.url === undefined };
}

/** Side panel only: calls `onChange` when the active tab changes or navigates. Returns the unsubscribe function. */
export function watchActiveTab(onChange: () => void): () => void {
  const onUpdated = (_id: number, info: chrome.tabs.OnUpdatedInfo) => {
    // `status` is always present; `url` only once the page is visible to us. Either means the page may be a different one now.
    if (info.status !== undefined || info.url !== undefined) onChange();
  };
  chrome.tabs.onActivated.addListener(onChange);
  chrome.tabs.onUpdated.addListener(onUpdated);
  chrome.windows.onFocusChanged.addListener(onChange);
  return () => {
    chrome.tabs.onActivated.removeListener(onChange);
    chrome.tabs.onUpdated.removeListener(onUpdated);
    chrome.windows.onFocusChanged.removeListener(onChange);
  };
}
