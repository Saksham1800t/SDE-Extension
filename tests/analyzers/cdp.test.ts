import { describe, expect, it } from 'vitest';
import { CdpError, createCdpManager, describeAttachError, isValidPreset, SESSION_MAX_MS, SETTLE_EXPRESSION, type CdpTimers, type DebuggerApi } from '../../src/background/cdp';
import { VIEWPORT_PRESETS } from '../../src/types/viewport';

const MOBILE = VIEWPORT_PRESETS[0]!;
const DESKTOP = VIEWPORT_PRESETS[2]!;

function fake(opts: { attach?: () => Error | null; failOn?: string } = {}) {
  const log: string[] = [];
  const detachListeners: Array<(s: { tabId?: number }, reason: string) => void> = [];
  const api: DebuggerApi = {
    attach: async (t) => {
      const err = opts.attach?.();
      if (err) throw err;
      log.push(`attach ${t.tabId}`);
    },
    detach: async (t) => void log.push(`detach ${t.tabId}`),
    sendCommand: async (t, method, params) => {
      log.push(`${method}${params && 'width' in params ? ` ${params.width}x${params.height}@${params.deviceScaleFactor}${params.mobile ? ' mobile' : ''}` : ''}`);
      if (method === opts.failOn) throw new Error('boom');
      return {};
    },
    onDetach: { addListener: (cb) => void detachListeners.push(cb) },
  };
  return { api, log, detach: (tabId: number, reason: string) => detachListeners.forEach((l) => l({ tabId }, reason)) };
}

function fakeTimers() {
  const pending = new Map<number, () => void>();
  let n = 0;
  const timers: CdpTimers & { fire(): void; count(): number } = {
    set: (fn) => (pending.set(++n, fn), n),
    clear: (h) => void pending.delete(h as number),
    fire: () => [...pending.values()].forEach((f) => f()),
    count: () => pending.size,
  };
  return timers;
}

const hooks = () => {
  const detached: Array<[number, string]> = [];
  return { detached, onDetached: (tabId: number, reason: string) => void detached.push([tabId, reason]) };
};

describe('a debugger session', () => {
  it('attaches, applies the size, waits for the page to settle, and stays open for the next size', async () => {
    const f = fake();
    const m = createCdpManager(f.api, hooks(), fakeTimers());
    await m.emulate(7, MOBILE);
    expect(f.log).toEqual(['attach 7', 'Emulation.setDeviceMetricsOverride 375x812@3 mobile', 'Emulation.setTouchEmulationEnabled', 'Runtime.evaluate']);
    expect(m.isOpen(7)).toBe(true);
    await m.emulate(7, DESKTOP);
    expect(f.log.filter((l) => l.startsWith('attach'))).toHaveLength(1); // one session for the whole run
    expect(f.log).toContain('Emulation.setDeviceMetricsOverride 1440x900@1');
  });

  it('puts the page back and detaches on release, in that order', async () => {
    const f = fake();
    const m = createCdpManager(f.api, hooks(), fakeTimers());
    await m.emulate(7, MOBILE);
    f.log.length = 0;
    await m.release(7);
    expect(f.log).toEqual(['Emulation.clearDeviceMetricsOverride', 'Emulation.setTouchEmulationEnabled', 'detach 7']);
    expect(m.isOpen(7)).toBe(false);
  });

  it('detaches even when restoring the page fails', async () => {
    const f = fake({ failOn: 'Emulation.clearDeviceMetricsOverride' });
    const m = createCdpManager(f.api, hooks(), fakeTimers());
    await m.emulate(7, MOBILE);
    await m.release(7);
    expect(f.log.at(-1)).toBe('detach 7');
    expect(m.isOpen(7)).toBe(false);
  });

  it('ends the session when a step fails, and reports it as an error', async () => {
    const f = fake({ failOn: 'Emulation.setDeviceMetricsOverride' });
    const m = createCdpManager(f.api, hooks(), fakeTimers());
    await expect(m.emulate(7, MOBILE)).rejects.toMatchObject({ failure: 'error' });
    expect(f.log.at(-1)).toBe('detach 7');
    expect(m.isOpen(7)).toBe(false);
  });

  it('a step failing in the middle of a run ends the run', async () => {
    const f = fake({ failOn: 'Runtime.evaluate' });
    const m = createCdpManager(f.api, hooks(), fakeTimers());
    await expect(m.emulate(7, MOBILE)).rejects.toBeInstanceOf(CdpError);
    expect(m.openTabs()).toEqual([]);
    expect(f.log).toContain('Emulation.clearDeviceMetricsOverride');
  });

  it('keeps separate tabs apart', async () => {
    const f = fake();
    const m = createCdpManager(f.api, hooks(), fakeTimers());
    await m.emulate(1, MOBILE);
    await m.emulate(2, DESKTOP);
    await m.release(1);
    expect(m.openTabs()).toEqual([2]);
    await m.releaseAll();
    expect(m.openTabs()).toEqual([]);
    expect(f.log.filter((l) => l.startsWith('detach'))).toEqual(['detach 1', 'detach 2']);
  });
});

describe('when something else is debugging the tab', () => {
  it('names the conflict and leaves nothing open', async () => {
    const f = fake({ attach: () => new Error('Another debugger is already attached to the tab with id: 7.') });
    const m = createCdpManager(f.api, hooks(), fakeTimers());
    const err = await m.emulate(7, MOBILE).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(CdpError);
    expect((err as CdpError).failure).toBe('conflict');
    expect((err as CdpError).message).toMatch(/close playwright, puppeteer/i);
    expect(m.isOpen(7)).toBe(false);
    expect(f.log).toEqual([]);
  });
  it('explains pages the browser will not let anyone debug', () => {
    expect(describeAttachError(new Error('Cannot attach to this target.')).failure).toBe('error');
    expect(describeAttachError(new Error('Cannot access a chrome:// URL')).message).toMatch(/does not allow/);
    expect(describeAttachError(new Error('weird')).message).toContain('weird');
  });
});

describe('without the permission', () => {
  it('fails with a named reason and does nothing', async () => {
    const m = createCdpManager(undefined, hooks(), fakeTimers());
    await expect(m.emulate(7, MOBILE)).rejects.toMatchObject({ failure: 'permission' });
    await expect(m.release(7)).resolves.toBeUndefined();
  });
});

describe('a session that ends without being asked to', () => {
  it('is forgotten and reported when the person cancels it from the browser bar', async () => {
    const f = fake();
    const h = hooks();
    const m = createCdpManager(f.api, h, fakeTimers());
    await m.emulate(7, MOBILE);
    f.detach(7, 'canceled_by_user');
    expect(h.detached).toEqual([[7, 'canceled_by_user']]);
    expect(m.isOpen(7)).toBe(false);
    f.log.length = 0;
    await m.release(7);
    expect(f.log).toEqual(['detach 7']); // harmless, and what ends an emulation left over from a lost session
  });
  it('ignores detaches of tabs it never opened', async () => {
    const f = fake();
    const h = hooks();
    createCdpManager(f.api, h, fakeTimers());
    f.detach(99, 'target_closed');
    expect(h.detached).toEqual([]);
  });
  it('is ended by the timer when nobody finishes it', async () => {
    const f = fake();
    const t = fakeTimers();
    const m = createCdpManager(f.api, hooks(), t);
    await m.emulate(7, MOBILE);
    expect(t.count()).toBe(1);
    t.fire();
    await new Promise((r) => setTimeout(r, 0));
    expect(m.isOpen(7)).toBe(false);
    expect(f.log).toContain('detach 7');
    expect(SESSION_MAX_MS).toBeLessThanOrEqual(300_000);
  });
  it('does not leave a timer behind after a normal release', async () => {
    const t = fakeTimers();
    const m = createCdpManager(fake().api, hooks(), t);
    await m.emulate(7, MOBILE);
    await m.release(7);
    expect(t.count()).toBe(0);
  });
});

describe('screen sizes', () => {
  it('accepts the presets and refuses nonsense', async () => {
    for (const p of VIEWPORT_PRESETS) expect(isValidPreset(p)).toBe(true);
    expect(isValidPreset({ ...MOBILE, width: 5 })).toBe(false);
    expect(isValidPreset({ ...MOBILE, height: 99999 })).toBe(false);
    expect(isValidPreset({ ...MOBILE, deviceScaleFactor: 0 })).toBe(false);
    const f = fake();
    const m = createCdpManager(f.api, hooks(), fakeTimers());
    await expect(m.emulate(7, { ...MOBILE, width: Number.NaN })).rejects.toBeInstanceOf(CdpError);
    expect(f.log).toEqual([]); // nothing was attached for a request that could not be honoured
  });
  it('the settle step is fixed text with a hard cap', () => {
    expect(SETTLE_EXPRESSION).toContain('document.fonts.ready');
    expect(SETTLE_EXPRESSION).toContain('2000');
    expect(SETTLE_EXPRESSION).toContain('300');
  });
});

describe('color schemes', () => {
  it('prefers the scheme, waits for the page to settle, and keeps the session for the next one', async () => {
    const f = fake();
    const m = createCdpManager(f.api, hooks(), fakeTimers());
    await m.setColorScheme(7, 'dark');
    expect(f.log).toEqual(['attach 7', 'Emulation.setEmulatedMedia', 'Runtime.evaluate']);
    await m.setColorScheme(7, 'light');
    expect(f.log.filter((l) => l.startsWith('attach'))).toHaveLength(1);
    expect(m.isOpen(7)).toBe(true);
  });
  it('clears the preference, and only that, when released', async () => {
    const f = fake();
    const m = createCdpManager(f.api, hooks(), fakeTimers());
    await m.setColorScheme(7, 'dark');
    f.log.length = 0;
    await m.release(7);
    expect(f.log).toEqual(['Emulation.setEmulatedMedia', 'detach 7']); // no screen-size override was set, so none is cleared
  });
  it('undoes both a screen size and a color scheme, and still detaches when one undo fails', async () => {
    const f = fake({ failOn: 'Emulation.clearDeviceMetricsOverride' });
    const m = createCdpManager(f.api, hooks(), fakeTimers());
    await m.emulate(7, MOBILE);
    await m.setColorScheme(7, 'dark');
    f.log.length = 0;
    await m.release(7);
    expect(f.log).toEqual(['Emulation.clearDeviceMetricsOverride', 'Emulation.setTouchEmulationEnabled', 'Emulation.setEmulatedMedia', 'detach 7']);
  });
  it('ends the session when applying it fails, and refuses an unknown scheme without attaching', async () => {
    const f = fake({ failOn: 'Emulation.setEmulatedMedia' });
    const m = createCdpManager(f.api, hooks(), fakeTimers());
    await expect(m.setColorScheme(7, 'dark')).rejects.toMatchObject({ failure: 'error' });
    expect(f.log.at(-1)).toBe('detach 7');
    const g = fake();
    const n = createCdpManager(g.api, hooks(), fakeTimers());
    await expect(n.setColorScheme(7, 'sepia' as 'dark')).rejects.toBeInstanceOf(CdpError);
    expect(g.log).toEqual([]);
  });
  it('names a conflict the same way', async () => {
    const f = fake({ attach: () => new Error('Another debugger is already attached to the tab with id: 7.') });
    const m = createCdpManager(f.api, hooks(), fakeTimers());
    await expect(m.setColorScheme(7, 'dark')).rejects.toMatchObject({ failure: 'conflict' });
  });
});

describe('borrowing a session for one request', () => {
  it('opens a session, runs the request, and ends the session', async () => {
    const f = fake();
    const m = createCdpManager(f.api, hooks(), fakeTimers());
    const seen = await m.withSession(7, async (send) => {
      await send('DOM.enable');
      return 'ok';
    });
    expect(seen).toBe('ok');
    expect(f.log).toEqual(['attach 7', 'DOM.enable', 'detach 7']);
    expect(m.isOpen(7)).toBe(false);
  });
  it('ends the session even when the request fails, naming the failure', async () => {
    const f = fake();
    const m = createCdpManager(f.api, hooks(), fakeTimers());
    await expect(m.withSession(7, async () => Promise.reject(new Error('nope')))).rejects.toMatchObject({ failure: 'error' });
    expect(f.log.at(-1)).toBe('detach 7');
    expect(m.isOpen(7)).toBe(false);
  });
  it('uses the session a run already has, and leaves it open for that run', async () => {
    const f = fake();
    const m = createCdpManager(f.api, hooks(), fakeTimers());
    await m.emulate(7, MOBILE);
    await m.withSession(7, async (send) => void (await send('DOM.enable')));
    expect(f.log.filter((l) => l.startsWith('attach'))).toHaveLength(1);
    expect(m.isOpen(7)).toBe(true);
    expect(f.log).not.toContain('detach 7');
  });
  it('reports a conflict from another debugger without leaving anything behind', async () => {
    const f = fake({ attach: () => new Error('Another debugger is already attached to the tab') });
    const m = createCdpManager(f.api, hooks(), fakeTimers());
    await expect(m.withSession(7, async () => 1)).rejects.toMatchObject({ failure: 'conflict' });
    expect(m.isOpen(7)).toBe(false);
  });
});
