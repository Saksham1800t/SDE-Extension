import { describe, expect, it, vi } from 'vitest';
import { createProbeStore } from '../../src/devtools/panel/stores/probe-store';
import type { PanelToWorker, WorkerToPanel } from '../../src/types/messages';

const make = () =>
  createProbeStore({
    request: (tabId, input: string[]): PanelToWorker => ({ kind: 'cdp/probe-states', tabId, targets: input.map((s) => ({ elementId: s, selector: s, group: 'g', kind: 'button' })) }),
    resultOf: (m: WorkerToPanel) => (m.kind === 'cdp/states' ? m.result : null),
    analyze: (r) => r.probes.length,
    nothingToDo: (input) => (input.length === 0 ? 'nothing' : null),
    messages: { permission: 'no permission', noAnswer: 'no answer', failed: 'failed' },
  });

const answer: WorkerToPanel = { kind: 'cdp/states', tabId: 1, result: { probes: [], unresolved: 0 } };
const failed: WorkerToPanel = { kind: 'cdp/state', tabId: 1, state: 'failed', failure: 'conflict', message: 'busy' };
const deps = (send: (m: PanelToWorker) => void, o: { granted?: boolean; input?: string[]; timeoutMs?: number } = {}) => ({ tabId: 1, send, requestPermission: async () => o.granted ?? true, input: o.input ?? ['#a'], ...(o.timeoutMs ? { timeoutMs: o.timeoutMs } : {}) });
const tick = () => new Promise((r) => setTimeout(r, 0));

describe('a one-request check', () => {
  it('asks the worker and keeps what the answer says', async () => {
    const s = make();
    const sent: PanelToWorker[] = [];
    const run = s.run(deps((m) => sent.push(m)));
    await tick();
    expect(s.getState().status).toBe('running');
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ kind: 'cdp/probe-states', tabId: 1 });
    s.onMessage(answer);
    await run;
    expect(s.getState()).toEqual({ status: 'done', analysis: 0, failure: null });
  });

  it('does not ask when the permission is refused, or there is nothing to try', async () => {
    const s = make();
    const send = vi.fn();
    await s.run(deps(send, { granted: false }));
    expect(s.getState()).toMatchObject({ status: 'failed', failure: { kind: 'permission', message: 'no permission' } });
    await s.run(deps(send, { input: [] }));
    expect(s.getState()).toMatchObject({ status: 'failed', failure: { kind: 'error', message: 'nothing' } });
    expect(send).not.toHaveBeenCalled();
  });

  it('shows a failure the worker reports, with its kind', async () => {
    const s = make();
    const run = s.run(deps(() => undefined));
    await tick();
    s.onMessage(failed);
    await run;
    expect(s.getState()).toMatchObject({ status: 'failed', failure: { kind: 'conflict', message: 'busy' } });
  });

  it('gives up when nothing answers, and releases the page', async () => {
    const s = make();
    const sent: PanelToWorker[] = [];
    await s.run(deps((m) => sent.push(m), { timeoutMs: 20 }));
    expect(s.getState()).toMatchObject({ status: 'failed', failure: { message: 'no answer' } });
    expect(sent.at(-1)).toEqual({ kind: 'cdp/release', tabId: 1 });
  });

  it('ignores messages that are not its own, and a second click while one is running', async () => {
    const s = make();
    const send = vi.fn();
    const run = s.run(deps(send));
    await tick();
    s.onMessage({ kind: 'pong', at: 1 });
    s.onMessage({ kind: 'cdp/state', tabId: 1, state: 'applied' });
    expect(s.getState().status).toBe('running');
    await s.run(deps(send));
    expect(send).toHaveBeenCalledTimes(1);
    s.onMessage(answer);
    await run;
    expect(s.getState().status).toBe('done');
  });

  it('drops an answer that arrives after the panel moved on', async () => {
    const s = make();
    const run = s.run(deps(() => undefined));
    await tick();
    s.reset();
    s.onMessage(answer);
    await run.catch(() => undefined);
    expect(s.getState().status).toBe('idle');
  });

  it('is not started twice while the permission prompt is open', async () => {
    const s = make();
    const send = vi.fn();
    let grant!: (v: boolean) => void;
    const slow = { ...deps(send), requestPermission: () => new Promise<boolean>((r) => (grant = r)) };
    const first = s.run(slow);
    await s.run(slow); // second click: ignored
    grant(true);
    await tick();
    s.onMessage(answer);
    await first;
    expect(send).toHaveBeenCalledTimes(1);
  });
});
