import { expect, type BrowserContext, type Page, type Worker } from '@playwright/test';
import type { OverlayBoxState } from '../../src/content/overlay';
import type { ElementSnapshot, FrameMeta } from '../../src/types/snapshot';

export interface ScannedFrame {
  elements: ElementSnapshot[];
  meta: FrameMeta | null;
}

export async function openSite(
  context: BrowserContext,
  serviceWorker: Worker,
  url: string,
  viewport?: { width: number; height: number },
): Promise<{ site: Page; tabId: number }> {
  const site = await context.newPage();
  if (viewport) await site.setViewportSize(viewport);
  await site.goto(url);
  // The test build has the fixture origin granted, so tabs.query can filter by url.
  const tabId = await serviceWorker.evaluate(async (u) => (await chrome.tabs.query({ url: u }))[0]?.id ?? -1, url);
  if (tabId < 0) throw new Error(`no tab found for ${url}`);
  return { site, tabId };
}

export async function openPanel(context: BrowserContext, extensionId: string, tabId: number, origin: string): Promise<Page> {
  const panel = await context.newPage();
  await panel.goto(`chrome-extension://${extensionId}/src/devtools/panel/panel.html?tabId=${tabId}&origin=${encodeURIComponent(origin)}`);
  return panel;
}

/** Runs a scan through the real panel -> service worker -> content script path. Resolves when `expectedDone` frames finish. */
export function scan(panel: Page, tabId: number, expectedDone = 1): Promise<Record<number, ScannedFrame>> {
  return panel.evaluate(
    ({ tabId, expectedDone }) =>
      new Promise<Record<number, { elements: unknown[]; meta: unknown }>>((resolve, reject) => {
        const port = chrome.runtime.connect({ name: 'uilint-panel' });
        const frames: Record<number, { elements: unknown[]; meta: unknown }> = {};
        let done = 0;
        const timer = setTimeout(() => reject(new Error('scan timed out')), 15000);
        port.onMessage.addListener((m: { kind: string; frameId?: number; elements?: unknown[]; done?: boolean; meta?: unknown; message?: string }) => {
          if (m.kind === 'error') return reject(new Error(m.message));
          if (m.kind !== 'scan/chunk' || m.frameId === undefined) return;
          const f = (frames[m.frameId] ??= { elements: [], meta: null });
          f.elements.push(...(m.elements ?? []));
          if (m.done) {
            f.meta = m.meta ?? null;
            if (++done >= expectedDone) {
              clearTimeout(timer);
              port.disconnect();
              resolve(frames);
            }
          }
        });
        port.postMessage({ kind: 'scan/start', tabId, requestId: 'test-' + Math.random().toString(36).slice(2) });
      }),
    { tabId, expectedDone },
  ) as Promise<Record<number, ScannedFrame>>;
}

export interface PhasedRun {
  viewport: ScannedFrame;
  rest: ScannedFrame;
  /** From the first request to the last chunk of the viewport request, measured inside the panel. */
  msViewport: number;
  /** ... and to the last chunk of the rest request. */
  msTotal: number;
  /** Elements the rest request reported (also when `keepRest` is false and `rest.elements` is empty). */
  restCount: number;
}

/** Drives the two-request protocol by hand, like the scan store does: a 'viewport' request, then a 'rest' request of the same session. */
export function scanPhased(panel: Page, tabId: number, keepRest = true, viewportOnly = false): Promise<PhasedRun> {
  return panel.evaluate(
    ({ tabId, keepRest, viewportOnly }) =>
      new Promise<{ viewport: { elements: unknown[]; meta: unknown }; rest: { elements: unknown[]; meta: unknown }; msViewport: number; msTotal: number; restCount: number }>((resolve, reject) => {
        const port = chrome.runtime.connect({ name: 'uilint-panel' });
        const sessionId = 'phased-' + Math.random().toString(36).slice(2);
        const got: Record<string, { elements: unknown[]; meta: unknown }> = { [sessionId]: { elements: [], meta: null }, [`${sessionId}-rest`]: { elements: [], meta: null } };
        const t0 = performance.now();
        let msViewport = 0;
        let restCount = 0;
        const timer = setTimeout(() => reject(new Error('phased scan timed out')), 60000);
        port.onMessage.addListener((m: { kind: string; requestId?: string; frameId?: number; elements?: unknown[]; done?: boolean; meta?: unknown; message?: string }) => {
          if (m.kind === 'error') return reject(new Error(m.message));
          if (m.kind !== 'scan/chunk' || m.frameId !== 0 || !m.requestId) return;
          const bucket = got[m.requestId];
          if (!bucket) return;
          restCount += m.requestId === sessionId ? 0 : (m.elements ?? []).length;
          if (m.requestId === sessionId || keepRest) bucket.elements.push(...(m.elements ?? []));
          if (!m.done) return;
          bucket.meta = m.meta ?? null;
          if (m.requestId === sessionId) {
            msViewport = performance.now() - t0;
            if (viewportOnly) {
              clearTimeout(timer);
              port.disconnect();
              return resolve({ viewport: bucket, rest: got[`${sessionId}-rest`]!, msViewport, msTotal: msViewport, restCount: 0 });
            }
            port.postMessage({ kind: 'scan/start', tabId, requestId: `${sessionId}-rest`, phase: 'rest', sessionId });
          } else {
            clearTimeout(timer);
            port.disconnect();
            resolve({ viewport: got[sessionId]!, rest: bucket, msViewport, msTotal: performance.now() - t0, restCount });
          }
        });
        port.postMessage({ kind: 'scan/start', tabId, requestId: sessionId, phase: 'viewport', sessionId });
      }),
    { tabId, keepRest, viewportOnly },
  ) as Promise<PhasedRun>;
}

/** Stable keys of what the accessibility stage reported (violations and incompletes only), sorted. */
export interface AxeFindings {
  keys: string[];
  /** Number of axe requests' chunks that carried each key: more than one means a duplicate. */
  duplicates: string[];
  /** Keys reported before the first request finished, i.e. by the viewport request. */
  firstRequestKeys: string[];
  elementsChecked: number;
}

/** Runs the axe stage either as one request (`phased: false`) or as viewport + rest requests of one session. */
export function axeFindings(panel: Page, tabId: number, phased: boolean): Promise<AxeFindings> {
  return panel.evaluate(
    ({ tabId, phased }) =>
      new Promise<{ keys: string[]; duplicates: string[]; firstRequestKeys: string[]; elementsChecked: number }>((resolve, reject) => {
        const port = chrome.runtime.connect({ name: 'uilint-panel' });
        const sid = 'axe-' + Math.random().toString(36).slice(2);
        const seen = new Set<string>();
        const duplicates: string[] = [];
        const first: string[] = [];
        let checked = 0;
        const timer = setTimeout(() => reject(new Error('axe stage timed out')), 150000);
        type Slice = { ruleId: string; kind: string; nodes: Array<{ elementId: string }> };
        port.onMessage.addListener((m: { kind: string; requestId?: string; frameId?: number; done?: boolean; rules?: Slice[]; meta?: { elementsChecked: number }; error?: string; message?: string }) => {
          if (m.kind === 'error') return reject(new Error(m.message));
          if (m.kind !== 'axe/chunk' || m.frameId !== 0) return;
          const isRest = m.requestId === `${sid}-rest`;
          if (m.requestId !== sid && !isRest) return;
          for (const r of m.rules ?? []) {
            if (r.kind === 'pass') continue;
            for (const n of r.nodes) {
              const key = `${r.ruleId}|${r.kind}|${n.elementId}`;
              if (seen.has(key)) duplicates.push(key);
              seen.add(key);
              if (!isRest) first.push(key);
            }
          }
          if (!m.done) return;
          if (m.error) return reject(new Error(m.error));
          checked += m.meta?.elementsChecked ?? 0;
          if (phased && !isRest) return void port.postMessage({ kind: 'axe/start', tabId, requestId: `${sid}-rest`, phase: 'rest', sessionId: sid });
          clearTimeout(timer);
          port.disconnect();
          resolve({ keys: [...seen].sort(), duplicates, firstRequestKeys: first.sort(), elementsChecked: checked });
        });
        port.postMessage(phased ? { kind: 'axe/start', tabId, requestId: sid, phase: 'viewport', sessionId: sid } : { kind: 'axe/start', tabId, requestId: sid });
      }),
    { tabId, phased },
  ) as Promise<AxeFindings>;
}

/** What the overlay is drawing, read from the extension's own isolated world (the page cannot see it). */
export async function overlayState(serviceWorker: Worker, tabId: number): Promise<OverlayBoxState[]> {
  return serviceWorker.evaluate(async (id) => {
    const results = await chrome.scripting.executeScript({ target: { tabId: id }, func: () => globalThis.__uilint?.overlayState() ?? [] });
    return (results[0]?.result ?? []) as never;
  }, tabId) as Promise<OverlayBoxState[]>;
}

/** Sends a message to the service worker over a fresh port, like the panel does. */
export async function sendViaPort(panel: Page, message: unknown): Promise<void> {
  await panel.evaluate(async (m) => {
    const port = chrome.runtime.connect({ name: 'uilint-panel' });
    port.postMessage(m);
    await new Promise((r) => setTimeout(r, 150)); // let the worker forward it before the port closes
    port.disconnect();
  }, message);
}

export interface UiIssue {
  ruleId: string;
  severity: string;
  outcome: string;
  confidence: string;
  text: string;
}

/** Grants access, scans through the panel UI and waits until the accessibility stage has finished too. */
export async function scanAndWait(panel: Page): Promise<void> {
  await panel.getByRole('button', { name: /enable scanning/i }).click();
  await panel.getByRole('button', { name: /scan page/i }).click();
  await panel.getByTestId('scan-status').filter({ hasText: /scan complete/i }).waitFor({ timeout: 15_000 });
  await panel.locator('[data-testid=health-report][data-a11y=done]').waitFor({ timeout: 60_000 });
}

export interface TimedScan {
  /** From sending scan/start to receiving the last chunk, measured inside the panel. */
  collectMs: number;
  elements: number;
  chunks: number;
}

/** Runs a scan through the real pipeline and returns only timings and counts, never the snapshot itself. */
export function timedScan(panel: Page, tabId: number): Promise<TimedScan> {
  return panel.evaluate(
    (id) =>
      new Promise<{ collectMs: number; elements: number; chunks: number }>((resolve, reject) => {
        const port = chrome.runtime.connect({ name: 'uilint-panel' });
        const requestId = 'timed-' + Math.random().toString(36).slice(2);
        let elements = 0;
        let chunks = 0;
        const t0 = performance.now();
        const timer = setTimeout(() => reject(new Error('scan timed out')), 120_000);
        port.onMessage.addListener((m: { kind: string; requestId?: string; frameId?: number; done?: boolean; elements?: unknown[]; message?: string }) => {
          if (m.kind === 'error') return reject(new Error(m.message));
          if (m.kind !== 'scan/chunk' || m.requestId !== requestId) return;
          chunks++;
          elements += m.elements?.length ?? 0;
          if (m.done && m.frameId === 0) {
            clearTimeout(timer);
            port.disconnect();
            resolve({ collectMs: performance.now() - t0, elements, chunks });
          }
        });
        port.postMessage({ kind: 'scan/start', tabId: id, requestId });
      }),
    tabId,
  );
}

export interface AxeRun {
  wallMs: number;
  axeMs: number;
  elementsChecked: number;
  ruleIds: string[];
}

/** Runs the axe stage through the real panel -> service worker -> content script path and waits for the top frame. */
export function runAxe(panel: Page, tabId: number, timeoutMs = 150_000, viewportOnly = false): Promise<AxeRun> {
  return panel.evaluate(
    ({ id, limit, viewportOnly }) =>
      new Promise<{ wallMs: number; axeMs: number; elementsChecked: number; ruleIds: string[] }>((resolve, reject) => {
        const port = chrome.runtime.connect({ name: 'uilint-panel' });
        const requestId = 'axe-' + Math.random().toString(36).slice(2);
        const ruleIds = new Set<string>();
        const t0 = performance.now();
        const timer = setTimeout(() => reject(new Error(`axe stage did not finish within ${limit} ms`)), limit);
        port.onMessage.addListener((m: { kind: string; requestId?: string; frameId?: number; done?: boolean; rules?: Array<{ ruleId: string }>; meta?: { axeMs: number; elementsChecked: number }; error?: string; message?: string }) => {
          if (m.kind === 'error') return reject(new Error(m.message));
          if (m.kind !== 'axe/chunk' || m.requestId !== requestId || m.frameId !== 0) return;
          for (const r of m.rules ?? []) ruleIds.add(r.ruleId);
          if (!m.done) return;
          clearTimeout(timer);
          port.disconnect();
          if (m.error) return reject(new Error(m.error));
          resolve({ wallMs: performance.now() - t0, axeMs: m.meta?.axeMs ?? 0, elementsChecked: m.meta?.elementsChecked ?? 0, ruleIds: [...ruleIds] });
        });
        port.postMessage(viewportOnly ? { kind: 'axe/start', tabId: id, requestId, phase: 'viewport', sessionId: requestId } : { kind: 'axe/start', tabId: id, requestId });
      }),
    { id: tabId, limit: timeoutMs, viewportOnly },
  );
}

/** Clicks Rescan and waits for the whole pipeline, including the accessibility stage, to finish again. */
export async function rescanAndWait(panel: Page): Promise<void> {
  await panel.getByRole('button', { name: /rescan/i }).click();
  await expect(panel.getByTestId('health-report')).not.toHaveAttribute('data-a11y', 'done');
  await expect(panel.getByTestId('health-report')).toHaveAttribute('data-a11y', 'done', { timeout: 60_000 });
}

export async function openTab(panel: Page, name: RegExp): Promise<void> {
  await panel.getByRole('tab', { name }).click();
}

/** Reads the issue cards of the open tab. */
export async function readIssues(panel: Page): Promise<UiIssue[]> {
  return panel.getByTestId('issue').evaluateAll((nodes) =>
    nodes.map((n) => ({
      ruleId: n.getAttribute('data-rule-id') ?? '',
      severity: n.getAttribute('data-severity') ?? '',
      outcome: n.getAttribute('data-outcome') ?? '',
      confidence: n.getAttribute('data-confidence') ?? '',
      text: n.textContent ?? '',
    })),
  );
}

/** Scans, then returns the failing issues from the Issues tab and goes back to the Health tab. */
export async function scanViaUi(panel: Page): Promise<UiIssue[]> {
  await scanAndWait(panel);
  await openTab(panel, /^issues/i);
  const issues = await readIssues(panel);
  await openTab(panel, /^health/i);
  return issues;
}
