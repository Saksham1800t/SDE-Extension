import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createScanStore, type WorkerLike } from '../../src/devtools/panel/stores/scan-store';
import type { ToWorker } from '../../src/devtools/panel/worker-protocol';
import type { HealthResult } from '../../src/types/analysis';
import type { FrameMeta } from '../../src/types/snapshot';
import { el } from './factory';

const meta = (coversPage: boolean): FrameMeta => ({
  origin: 'http://x', url: 'http://x/', context: 'main', viewport: { width: 1000, height: 800 }, documentScroll: { scrollWidth: 1000, clientWidth: 1000 },
  closedShadowRootsScanned: 0, excludedSubtrees: 0, coversPage,
});

export function setup() {
  const posted: ToWorker[] = [];
  const worker: WorkerLike = { postMessage: (m) => void posted.push(m), onmessage: null, terminate: vi.fn() };
  const sent: Array<Record<string, unknown>> = [];
  const store = createScanStore({ createWorker: () => worker, frameGraceMs: 400, timeoutMs: 5000, axeTimeoutMs: 120_000 });
  const begin = () => store.begin((m) => void sent.push(m as unknown as Record<string, unknown>), 7);
  const chunk = (requestId: string, frameId: number, n: number, done = false, m?: FrameMeta) =>
    store.onChunk({ kind: 'scan/chunk', requestId, frameId, elements: Array.from({ length: n }, () => el()), done, ...(m ? { meta: m } : {}) });
  const axeChunk = (requestId: string, frameId: number, o: { done?: boolean; error?: string } = {}) =>
    store.onAxeChunk({ kind: 'axe/chunk', requestId, frameId, rules: [], done: o.done ?? false, ...(o.error ? { error: o.error } : {}) });
  const requests = () => sent.map((m) => `${String(m.kind)}:${String(m.phase)}`);
  return { store, worker, posted, sent, begin, chunk, axeChunk, requests };
}

describe('scan store: requests and the first phase', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('starts with a viewport scan request carrying the session id, and resets the worker', () => {
    const { store, posted, sent, begin } = setup();
    const id = begin();
    expect(sent).toEqual([{ kind: 'scan/start', tabId: 7, requestId: id, phase: 'viewport', sessionId: id }]);
    expect(posted[0]).toEqual({ kind: 'reset' });
    expect(store.getState()).toMatchObject({ status: 'scanning', viewportReady: false });
  });

  it('counts elements and feeds the worker', () => {
    const { store, posted, begin, chunk } = setup();
    const id = begin();
    chunk(id, 0, 3);
    chunk(id, 0, 2);
    expect(store.getState().scannedElements).toBe(5);
    expect(posted.filter((m) => m.kind === 'chunk')).toHaveLength(2);
  });

  it('ignores chunks from a stale scan, and from a request that is not part of this session', () => {
    const { store, begin, chunk } = setup();
    const first = begin();
    const second = begin();
    chunk(first, 0, 10, true, meta(false));
    chunk(`${second}x`, 0, 10);
    expect(store.getState().scannedElements).toBe(0);
    expect(store.getState().viewportReady).toBe(false);
  });

  it('does not treat a child frame as the end of the viewport phase', () => {
    const { store, sent, begin, chunk } = setup();
    const id = begin();
    chunk(id, 3, 1, true, meta(false));
    expect(store.getState().viewportReady).toBe(false);
    expect(sent).toHaveLength(1);
  });
});

describe('scan store: a small page (the viewport pass covered everything)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('goes native viewport -> native rest -> axe viewport -> axe rest, native results first', () => {
    const { store, posted, begin, chunk, axeChunk, requests } = setup();
    const id = begin();
    chunk(id, 0, 4, true, meta(true));
    expect(posted).toContainEqual({ kind: 'viewport-done', coversPage: true });
    expect(requests()).toEqual(['scan/start:viewport', 'scan/start:rest']); // the rest request follows at once, with no grace window
    expect(store.getState()).toMatchObject({ status: 'scanning', viewportReady: true });

    chunk(`${id}-rest`, 0, 0, true);
    vi.advanceTimersByTime(399);
    expect(store.getState().status).toBe('scanning');
    vi.advanceTimersByTime(1);
    expect(store.getState()).toMatchObject({ status: 'done', axe: { status: 'running' } });
    expect(posted.find((m) => m.kind === 'finish')).toMatchObject({ collectMs: expect.any(Number) });
    expect(requests().slice(2)).toEqual(['axe/start:viewport']);

    axeChunk(`${id}-axe`, 0, { done: true });
    expect(requests().slice(3)).toEqual(['axe/start:rest']); // no grace between the two axe requests either
    axeChunk(`${id}-axe-rest`, 0, { done: true });
    expect(store.getState().axe.status).toBe('running');
    vi.advanceTimersByTime(400);
    expect(store.getState().axe).toEqual({ status: 'done', error: null });
    expect(posted.at(-1)).toEqual({ kind: 'axe/finish', unavailable: false });
  });

  it('a late frame resets the grace window of the rest request', () => {
    const { store, begin, chunk } = setup();
    const id = begin();
    chunk(id, 0, 1, true, meta(true));
    chunk(`${id}-rest`, 0, 1, true);
    vi.advanceTimersByTime(300);
    chunk(`${id}-rest`, 5, 1, true);
    vi.advanceTimersByTime(300);
    expect(store.getState().status).toBe('scanning');
    vi.advanceTimersByTime(100);
    expect(store.getState().status).toBe('done');
  });
});

describe('scan store: a large page (viewport first, then the rest)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('goes native viewport -> axe viewport -> native rest -> axe rest', () => {
    const { store, posted, begin, chunk, axeChunk, requests } = setup();
    const id = begin();
    chunk(id, 0, 50, true, meta(false));
    expect(posted).toContainEqual({ kind: 'viewport-done', coversPage: false });
    expect(store.getState()).toMatchObject({ status: 'scanning', viewportReady: true, axe: { status: 'running' } });
    expect(requests()).toEqual(['scan/start:viewport', 'axe/start:viewport']);

    axeChunk(`${id}-axe`, 0, { done: true });
    expect(requests()).toEqual(['scan/start:viewport', 'axe/start:viewport', 'scan/start:rest']);
    expect(store.getState().status).toBe('scanning');

    chunk(`${id}-rest`, 0, 500, true);
    vi.advanceTimersByTime(400);
    expect(store.getState().status).toBe('done');
    expect(requests().at(-1)).toBe('axe/start:rest');
    expect(store.getState().axe.status).toBe('running'); // still running: only its first half has finished

    axeChunk(`${id}-axe-rest`, 0, { done: true });
    vi.advanceTimersByTime(400);
    expect(store.getState()).toMatchObject({ status: 'done', axe: { status: 'done' } });
    expect(posted.filter((m) => m.kind === 'axe/begin')).toHaveLength(1);
  });

  it('tags axe chunks with their phase so the worker adds the two timings up', () => {
    const { posted, begin, chunk, axeChunk } = setup();
    const id = begin();
    chunk(id, 0, 1, true, meta(false));
    axeChunk(`${id}-axe`, 0);
    axeChunk(`${id}-axe`, 0, { done: true });
    chunk(`${id}-rest`, 0, 0, true);
    vi.advanceTimersByTime(400);
    axeChunk(`${id}-axe-rest`, 0);
    expect(posted.filter((m) => m.kind === 'axe/chunk').map((m) => (m as { phase?: string }).phase)).toEqual(['viewport', 'viewport', 'rest']);
  });

  it('still scans the rest of the page when the accessibility run fails in the viewport', () => {
    const { store, posted, begin, chunk, axeChunk, requests } = setup();
    const id = begin();
    chunk(id, 0, 1, true, meta(false));
    axeChunk(`${id}-axe`, 0, { done: true, error: 'boom' });
    expect(store.getState().axe).toEqual({ status: 'unavailable', error: 'boom' });
    expect(posted.at(-1)).toEqual({ kind: 'axe/finish', unavailable: true });
    expect(requests().at(-1)).toBe('scan/start:rest');
    chunk(`${id}-rest`, 0, 5, true);
    vi.advanceTimersByTime(400);
    expect(store.getState().status).toBe('done');
    expect(requests().filter((r) => r.startsWith('axe/')).length).toBe(1); // no second accessibility request after a failure
  });

  it('still scans the rest of the page when the viewport accessibility run times out', () => {
    const { store, begin, chunk, requests } = setup();
    const id = begin();
    chunk(id, 0, 1, true, meta(false));
    vi.advanceTimersByTime(120_000);
    expect(store.getState().axe.status).toBe('unavailable');
    expect(store.getState().axe.error).toMatch(/timed out/i);
    expect(requests().at(-1)).toBe('scan/start:rest');
  });

  it('does not let the native timeout fire while the viewport accessibility run is working', () => {
    const { store, begin, chunk } = setup();
    const id = begin();
    chunk(id, 0, 1, true, meta(false));
    vi.advanceTimersByTime(60_000); // far past the 5 s native timeout, well inside the 120 s accessibility timeout
    expect(store.getState()).toMatchObject({ status: 'scanning', axe: { status: 'running' } });
  });

  it('ignores accessibility chunks of another request, and late chunks of a previous scan', () => {
    const { posted, begin, chunk, axeChunk } = setup();
    const first = begin();
    chunk(first, 0, 1, true, meta(false));
    const second = begin();
    axeChunk('someone-else-axe', 0, { done: true });
    axeChunk(`${first}-axe`, 0, { done: true });
    expect(posted.filter((m) => m.kind === 'axe/chunk')).toHaveLength(0);
    expect(second).not.toBe(first);
  });
});

describe('scan store: failures, timeouts and results', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('times out when the top frame never finishes the viewport request', () => {
    const { store, begin } = setup();
    begin();
    vi.advanceTimersByTime(5000);
    expect(store.getState()).toMatchObject({ status: 'error' });
    expect(store.getState().error).toMatch(/timed out/i);
  });

  it('restarts the native timeout for the rest request, so a slow viewport pass does not eat the rest’s time', () => {
    const { store, begin, chunk } = setup();
    const id = begin();
    vi.advanceTimersByTime(4000);
    chunk(id, 0, 1, true, meta(true)); // the rest request starts now
    vi.advanceTimersByTime(4000);
    expect(store.getState().status).toBe('scanning');
    vi.advanceTimersByTime(1000);
    expect(store.getState().status).toBe('error');
  });

  it('fail() with a different requestId is ignored; with a native or accessibility id of this scan it counts', () => {
    const { store, begin, chunk } = setup();
    const id = begin();
    store.fail('nope', 'other');
    expect(store.getState().status).toBe('scanning');
    store.fail('boom', id);
    expect(store.getState()).toMatchObject({ status: 'error', error: 'boom' });
    const second = begin();
    chunk(second, 0, 1, true, meta(false));
    store.fail('axe broke', `${second}-axe`);
    expect(store.getState().status).toBe('scanning');
    expect(store.getState().axe).toMatchObject({ status: 'unavailable', error: 'axe broke' });
  });

  it('stores worker results and notifies subscribers', () => {
    const { store, worker, begin } = setup();
    const seen: string[] = [];
    store.subscribe(() => seen.push(store.getState().status));
    begin();
    const result = { partial: true } as HealthResult;
    worker.onmessage?.({ data: { kind: 'result', result } });
    expect(store.getState().result).toBe(result);
    expect(seen.length).toBeGreaterThanOrEqual(2);
  });

  it('a new scan resets the state of the old one', () => {
    const { store, begin, chunk } = setup();
    const first = begin();
    chunk(first, 0, 5, true, meta(false));
    expect(store.getState()).toMatchObject({ viewportReady: true, axe: { status: 'running' } });
    begin();
    expect(store.getState()).toMatchObject({ viewportReady: false, axe: { status: 'idle' }, scannedElements: 0 });
  });
});
