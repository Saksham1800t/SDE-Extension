// Debugger sessions (PLAN §7.3). The extension is attached to a tab only while a feature that needs it runs:
//   attach (in try) -> emulate -> ... -> restore the page -> detach (in finally).
// A session is kept between the steps of one feature (the panel asks for one screen size after another), so everything here is
// built to end it: `release` always detaches, a failure during a step releases, the panel going away releases, and a timer
// releases a session nobody finished. Written against a small interface so it can be tested without a browser.
import type { CdpFailure, ColorScheme, ViewportPreset } from '../types/viewport';
import { COLOR_SCHEMES } from '../types/viewport';
import { MAX_VIEWPORT, MIN_VIEWPORT } from '../types/viewport';

export interface DebuggerTarget {
  tabId: number;
}

/** The part of `chrome.debugger` this module uses. */
export interface DebuggerApi {
  attach(target: DebuggerTarget, requiredVersion: string): Promise<void>;
  detach(target: DebuggerTarget): Promise<void>;
  sendCommand(target: DebuggerTarget, method: string, params?: Record<string, unknown>): Promise<unknown>;
  onDetach: { addListener(cb: (source: { tabId?: number }, reason: string) => void): void };
}

export class CdpError extends Error {
  constructor(
    readonly failure: CdpFailure,
    message: string,
  ) {
    super(message);
    this.name = 'CdpError';
  }
}

export const CDP_VERSION = '1.3';
/** A session nobody finished is ended after this long. */
export const SESSION_MAX_MS = 180_000;

const CONFLICT = /another debugger is already attached/i;

/** Names the failure so the panel can say what to do about it. */
export function describeAttachError(e: unknown): CdpError {
  const text = e instanceof Error ? e.message : String(e);
  if (CONFLICT.test(text)) return new CdpError('conflict', 'Another debugger is already attached to this tab. Close Playwright, Puppeteer or other developer-tool extensions that are debugging it, then try again.');
  if (/cannot (attach|access)|not allowed|extensions gallery|chrome:\/\//i.test(text)) return new CdpError('error', 'The browser does not allow debugging this kind of page.');
  return new CdpError('error', `Could not start the debugger session: ${text}`);
}

/**
 * Runs in the page and resolves once it has stopped changing: two animation frames, web fonts loaded, then 300 ms with no
 * DOM change (never longer than 2 s in all). It only observes. Fixed text, nothing from the page or the person is put into it.
 */
export const SETTLE_EXPRESSION = `(async () => {
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  if (document.fonts && document.fonts.ready) await document.fonts.ready;
  await new Promise((resolve) => {
    let quiet;
    const cap = setTimeout(done, 2000);
    const watcher = new MutationObserver(() => { clearTimeout(quiet); quiet = setTimeout(done, 300); });
    function done() { watcher.disconnect(); clearTimeout(cap); clearTimeout(quiet); resolve(undefined); }
    watcher.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
    quiet = setTimeout(done, 300);
  });
  return true;
})()`;

export function isValidPreset(p: ViewportPreset): boolean {
  const inRange = (n: number) => Number.isFinite(n) && n >= MIN_VIEWPORT && n <= MAX_VIEWPORT;
  return inRange(p.width) && inRange(p.height) && Number.isFinite(p.deviceScaleFactor) && p.deviceScaleFactor >= 1 && p.deviceScaleFactor <= 4;
}

export interface CdpHooks {
  /** A session ended without being asked to (the person pressed Cancel on the browser's debugging bar, or the tab closed). */
  onDetached(tabId: number, reason: string): void;
}

export interface CdpTimers {
  set(fn: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

const REAL_TIMERS: CdpTimers = { set: (fn, ms) => setTimeout(fn, ms), clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>) };

export function createCdpManager(api: DebuggerApi | undefined, hooks: CdpHooks, timers: CdpTimers = REAL_TIMERS) {
  interface Session {
    timer: unknown;
    /** A screen-size override is in place. */
    sized: boolean;
    /** A color-scheme override is in place. */
    media: boolean;
  }
  const sessions = new Map<number, Session>();

  api?.onDetach.addListener((source, reason) => {
    const tabId = source.tabId;
    if (tabId === undefined) return;
    const s = sessions.get(tabId);
    if (!s) return;
    timers.clear(s.timer);
    sessions.delete(tabId); // the browser already ended it: there is nothing left to detach
    hooks.onDetached(tabId, reason);
  });

  const send = (tabId: number, method: string, params?: Record<string, unknown>) => {
    if (!api) throw new CdpError('permission', 'The debugger permission has not been granted.');
    return api.sendCommand({ tabId }, method, params);
  };

  async function open(tabId: number): Promise<void> {
    if (!api) throw new CdpError('permission', 'The debugger permission has not been granted.');
    if (sessions.has(tabId)) return;
    try {
      await api.attach({ tabId }, CDP_VERSION);
    } catch (e) {
      throw describeAttachError(e);
    }
    const timer = timers.set(() => void release(tabId), SESSION_MAX_MS);
    sessions.set(tabId, { timer, sized: false, media: false });
  }

  /** Puts the page back and ends the session. Detaches whatever happens to the commands before it. */
  async function release(tabId: number): Promise<void> {
    const s = sessions.get(tabId);
    if (!s) {
      // Nothing is remembered for this tab (the worker may have restarted mid-session). Detaching is harmless if we are not attached,
      // and it is what ends an emulation override that is still in place.
      try {
        await api?.detach({ tabId });
      } catch {
        // not attached
      }
      return;
    }
    timers.clear(s.timer);
    sessions.delete(tabId);
    try {
      // Each is undone on its own, so one failing does not leave the other in place.
      if (s.sized) {
        await api!.sendCommand({ tabId }, 'Emulation.clearDeviceMetricsOverride').catch(() => undefined);
        await api!.sendCommand({ tabId }, 'Emulation.setTouchEmulationEnabled', { enabled: false }).catch(() => undefined);
      }
      if (s.media) await api!.sendCommand({ tabId }, 'Emulation.setEmulatedMedia', { features: [] }).catch(() => undefined);
    } finally {
      try {
        await api!.detach({ tabId });
      } catch {
        // already detached
      }
    }
  }

  /** Shows the page at this size and waits until it has settled. The session stays open for the next size. */
  async function emulate(tabId: number, preset: ViewportPreset): Promise<void> {
    if (!isValidPreset(preset)) throw new CdpError('error', 'That screen size is not supported.');
    await open(tabId);
    try {
      const s = sessions.get(tabId)!;
      s.sized = true; // from here on, release has something to undo
      await send(tabId, 'Emulation.setDeviceMetricsOverride', { width: preset.width, height: preset.height, deviceScaleFactor: preset.deviceScaleFactor, mobile: preset.mobile });
      await send(tabId, 'Emulation.setTouchEmulationEnabled', { enabled: preset.mobile, maxTouchPoints: preset.mobile ? 5 : 1 });
      await send(tabId, 'Runtime.evaluate', { expression: SETTLE_EXPRESSION, awaitPromise: true, returnByValue: true });
    } catch (e) {
      await release(tabId); // a step failed: do not leave the page resized
      throw e instanceof CdpError ? e : new CdpError('error', `The screen size could not be applied: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  /** Shows the page with this color scheme preferred and waits until it has settled. The session stays open for the next one. */
  async function setColorScheme(tabId: number, scheme: ColorScheme): Promise<void> {
    if (!COLOR_SCHEMES.includes(scheme)) throw new CdpError('error', 'That color scheme is not supported.');
    await open(tabId);
    try {
      const s = sessions.get(tabId)!;
      s.media = true;
      await send(tabId, 'Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
      await send(tabId, 'Runtime.evaluate', { expression: SETTLE_EXPRESSION, awaitPromise: true, returnByValue: true });
    } catch (e) {
      await release(tabId);
      throw e instanceof CdpError ? e : new CdpError('error', `The color scheme could not be applied: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  /**
   * Runs `fn` with a way to send debugger commands to the tab. Uses the session that is already open (a screen-size or color-scheme
   * run in progress keeps its own) or opens one for this call and ends it afterwards.
   */
  async function withSession<T>(tabId: number, fn: (sendCommand: (method: string, params?: Record<string, unknown>) => Promise<unknown>) => Promise<T>): Promise<T> {
    const borrowed = sessions.has(tabId);
    await open(tabId);
    try {
      return await fn((method, params) => send(tabId, method, params));
    } catch (e) {
      throw e instanceof CdpError ? e : new CdpError('error', `The debugger could not read the page: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      if (!borrowed) await release(tabId);
    }
  }

  return {
    emulate,
    withSession,
    setColorScheme,
    release,
    /** Ends every session, for when the panel goes away. */
    async releaseAll(): Promise<void> {
      await Promise.all([...sessions.keys()].map((id) => release(id)));
    },
    isOpen: (tabId: number): boolean => sessions.has(tabId),
    openTabs: (): number[] => [...sessions.keys()],
  };
}

export type CdpManager = ReturnType<typeof createCdpManager>;
