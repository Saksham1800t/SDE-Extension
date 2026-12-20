import { describe, expect, it } from 'vitest';
import { isContentToWorker, isPanelToWorker, isWorkerToContent, isWorkerToPanel } from '../../src/types/messages';

describe('message guards', () => {
  it('accepts valid panel messages', () => {
    expect(isPanelToWorker({ kind: 'ping', tabId: 1 })).toBe(true);
    expect(isPanelToWorker({ kind: 'scan/start', tabId: 1, requestId: 'a' })).toBe(true);
  });
  it('drops unknown or malformed messages', () => {
    expect(isPanelToWorker({ kind: 'nope' })).toBe(false);
    expect(isPanelToWorker({ kind: 'ping', tabId: 'x' })).toBe(false);
    expect(isPanelToWorker(null)).toBe(false);
    expect(isWorkerToPanel({ kind: 'pong' })).toBe(false);
    expect(isWorkerToPanel({ kind: 'pong', at: 1 })).toBe(true);
    expect(isContentToWorker({ kind: 'scan/chunk', requestId: 'a', frameId: 0, elements: [], done: true })).toBe(true);
    expect(isContentToWorker({ kind: 'scan/chunk', requestId: 'a' })).toBe(false);
  });
});

describe('viewport-first phase fields', () => {
  const base = { tabId: 1, requestId: 'r' };

  it('scan/start and axe/start accept no phase, or a known phase with a session id', () => {
    for (const kind of ['scan/start', 'axe/start']) {
      expect(isPanelToWorker({ kind, ...base })).toBe(true);
      expect(isPanelToWorker({ kind, ...base, phase: 'viewport', sessionId: 's' })).toBe(true);
      expect(isPanelToWorker({ kind, ...base, phase: 'rest', sessionId: 's' })).toBe(true);
    }
  });

  it('rejects an unknown phase, a non-string session id and an oversized one', () => {
    for (const kind of ['scan/start', 'axe/start']) {
      expect(isPanelToWorker({ kind, ...base, phase: 'all' })).toBe(false);
      expect(isPanelToWorker({ kind, ...base, phase: 'later' })).toBe(false);
      expect(isPanelToWorker({ kind, ...base, phase: 'rest', sessionId: 7 })).toBe(false);
      expect(isPanelToWorker({ kind, ...base, phase: 'rest', sessionId: 'x'.repeat(101) })).toBe(false);
    }
  });

  it('the content-side requests carry the same fields and are validated the same way', () => {
    // These guards are what the content script trusts, so a page that forged a message could not select a phase out of the set.
    expect(isWorkerToContent({ kind: 'scan/request', requestId: 'r', phase: 'viewport', sessionId: 's' })).toBe(true);
    expect(isWorkerToContent({ kind: 'axe/request', requestId: 'r', phase: 'rest', sessionId: 's' })).toBe(true);
    expect(isWorkerToContent({ kind: 'scan/request', requestId: 'r' })).toBe(true);
    expect(isWorkerToContent({ kind: 'scan/request', requestId: 'r', phase: 'everything' })).toBe(false);
    expect(isWorkerToContent({ kind: 'axe/request', requestId: 'r', sessionId: {} })).toBe(false);
  });

  it('answers a ping from the service worker', () => {
    expect(isWorkerToContent({ kind: 'content/ping' })).toBe(true);
    expect(isPanelToWorker({ kind: 'content/ping' })).toBe(false);
  });

  it('frame meta accepts skippedFrames only as a short list of strings', () => {
    const meta = { origin: 'o', url: 'u', context: 'main', viewport: { width: 1, height: 1 }, documentScroll: { scrollWidth: 1, clientWidth: 1 }, closedShadowRootsScanned: 0, excludedSubtrees: 0 };
    const chunk = (m: unknown) => ({ kind: 'scan/chunk', requestId: 'r', frameId: 0, elements: [], done: true, meta: m });
    expect(isWorkerToPanel(chunk({ ...meta, skippedFrames: ['http://localhost:3000'] }))).toBe(true);
    expect(isWorkerToPanel(chunk({ ...meta, skippedFrames: [3] }))).toBe(false);
    expect(isWorkerToPanel(chunk({ ...meta, skippedFrames: 'http://x' }))).toBe(false);
    expect(isWorkerToPanel(chunk({ ...meta, skippedFrames: Array.from({ length: 51 }, (_, i) => `http://h${i}`) }))).toBe(false);
  });

  it('frame meta accepts coversPage only as a boolean', () => {
    const meta = { origin: 'o', url: 'u', context: 'main', viewport: { width: 1, height: 1 }, documentScroll: { scrollWidth: 1, clientWidth: 1 }, closedShadowRootsScanned: 0, excludedSubtrees: 0 };
    const chunk = (m: unknown) => ({ kind: 'scan/chunk', requestId: 'r', frameId: 0, elements: [], done: true, meta: m });
    expect(isWorkerToPanel(chunk({ ...meta, coversPage: true }))).toBe(true);
    expect(isWorkerToPanel(chunk(meta))).toBe(true);
    expect(isWorkerToPanel(chunk({ ...meta, coversPage: 'yes' }))).toBe(false);
  });
});

describe('debugger messages', () => {
  const preset = { id: 'mobile', label: 'Mobile', width: 375, height: 812, deviceScaleFactor: 3, mobile: true };
  it('accepts a screen size within range and a release', () => {
    expect(isPanelToWorker({ kind: 'cdp/emulate', tabId: 1, preset })).toBe(true);
    expect(isPanelToWorker({ kind: 'cdp/release', tabId: 1 })).toBe(true);
  });
  it('refuses sizes outside what the browser should be asked for, and malformed presets', () => {
    for (const bad of [{ width: 10 }, { width: 99999 }, { height: Number.NaN }, { deviceScaleFactor: 0 }, { deviceScaleFactor: 9 }, { mobile: 'yes' }, { id: 'x'.repeat(50) }]) {
      expect(isPanelToWorker({ kind: 'cdp/emulate', tabId: 1, preset: { ...preset, ...bad } })).toBe(false);
    }
    expect(isPanelToWorker({ kind: 'cdp/emulate', tabId: 1 })).toBe(false);
    expect(isPanelToWorker({ kind: 'cdp/emulate', tabId: 'x', preset })).toBe(false);
  });
  it('reads the state the worker reports back', () => {
    expect(isWorkerToPanel({ kind: 'cdp/state', tabId: 1, state: 'applied', presetId: 'mobile' })).toBe(true);
    expect(isWorkerToPanel({ kind: 'cdp/state', tabId: 1, state: 'failed', failure: 'conflict', message: 'busy' })).toBe(true);
    expect(isWorkerToPanel({ kind: 'cdp/state', tabId: 1, state: 'weird' })).toBe(false);
    expect(isWorkerToPanel({ kind: 'cdp/state', tabId: 1, state: 'failed', failure: 'nope' })).toBe(false);
  });
});

describe('color scheme messages', () => {
  it('accepts light and dark, and nothing else', () => {
    expect(isPanelToWorker({ kind: 'cdp/scheme', tabId: 1, scheme: 'dark' })).toBe(true);
    expect(isPanelToWorker({ kind: 'cdp/scheme', tabId: 1, scheme: 'light' })).toBe(true);
    expect(isPanelToWorker({ kind: 'cdp/scheme', tabId: 1, scheme: 'sepia' })).toBe(false);
    expect(isPanelToWorker({ kind: 'cdp/scheme', tabId: 1 })).toBe(false);
    expect(isPanelToWorker({ kind: 'cdp/scheme', tabId: 'x', scheme: 'dark' })).toBe(false);
  });
});

describe('interaction state messages', () => {
  const target = { elementId: 'e1', selector: 'main > button', group: 'button:md', kind: 'button' };
  const probe = { ...target, disabled: false, changes: { hover: ['color'], 'focus-visible': [], active: [] } };
  it('accepts a request for a few elements', () => {
    expect(isPanelToWorker({ kind: 'cdp/probe-states', tabId: 1, targets: [target] })).toBe(true);
    expect(isPanelToWorker({ kind: 'cdp/probe-states', tabId: 1, targets: [] })).toBe(true);
  });
  it('refuses too many, malformed or oversized targets', () => {
    expect(isPanelToWorker({ kind: 'cdp/probe-states', tabId: 1, targets: Array.from({ length: 41 }, () => target) })).toBe(false);
    expect(isPanelToWorker({ kind: 'cdp/probe-states', tabId: 1, targets: [{ ...target, selector: '' }] })).toBe(false);
    expect(isPanelToWorker({ kind: 'cdp/probe-states', tabId: 1, targets: [{ ...target, selector: 'x'.repeat(2001) }] })).toBe(false);
    expect(isPanelToWorker({ kind: 'cdp/probe-states', tabId: 1, targets: [{ elementId: 'e' }] })).toBe(false);
    expect(isPanelToWorker({ kind: 'cdp/probe-states', tabId: 'x', targets: [] })).toBe(false);
  });
  it('checks the text colors when they are sent', () => {
    const look = { color: 'rgb(0, 0, 0)', background: 'rgb(255, 255, 255)', unclear: false };
    const text = { fontSizePx: 14, fontWeight: 400, looks: { rest: look, hover: look, 'focus-visible': look, active: look } };
    const send = (t: unknown) => isWorkerToPanel({ kind: 'cdp/states', tabId: 1, result: { probes: [{ ...probe, text: t }], unresolved: 0 } });
    expect(send(text)).toBe(true);
    expect(send({ ...text, looks: { rest: look } })).toBe(false);
    expect(send({ ...text, looks: { ...text.looks, hover: { ...look, color: 'x'.repeat(101) } } })).toBe(false);
    expect(send({ ...text, fontSizePx: 'big' })).toBe(false);
    expect(isPanelToWorker({ kind: 'cdp/probe-states', tabId: 1, targets: [{ ...target, ownText: 'yes' }] })).toBe(false);
  });
  it('reads the result the worker sends back', () => {
    expect(isWorkerToPanel({ kind: 'cdp/states', tabId: 1, result: { probes: [probe], unresolved: 2 } })).toBe(true);
    expect(isWorkerToPanel({ kind: 'cdp/states', tabId: 1, result: { probes: [{ ...probe, disabled: 'no' }], unresolved: 0 } })).toBe(false);
    expect(isWorkerToPanel({ kind: 'cdp/states', tabId: 1, result: { probes: [{ ...probe, changes: { hover: [] } }], unresolved: 0 } })).toBe(false);
    expect(isWorkerToPanel({ kind: 'cdp/states', tabId: 1, result: { probes: [] } })).toBe(false);
  });
});

describe('keyboard walk messages', () => {
  const stop = { index: 0, tag: 'a', role: null, label: 'Home', path: 'a:nth-child(1)', tabindex: null, rect: { x: 0, y: 0, width: 10, height: 10 }, hidden: false, offscreen: false, coveredPoints: 0, sampledPoints: 5, inFrame: false };
  const walk = { stops: [stop], ended: 'cycle', tabbable: ['a:nth-child(1)'], modalOpen: false };
  it('accepts a request that carries only the tab', () => {
    expect(isPanelToWorker({ kind: 'cdp/walk-keyboard', tabId: 1 })).toBe(true);
    expect(isPanelToWorker({ kind: 'cdp/walk-keyboard' })).toBe(false);
  });
  it('reads the walk the worker sends back', () => {
    expect(isWorkerToPanel({ kind: 'cdp/keyboard', tabId: 1, result: walk })).toBe(true);
    expect(isWorkerToPanel({ kind: 'cdp/keyboard', tabId: 1, result: { ...walk, ended: 'sideways' } })).toBe(false);
    expect(isWorkerToPanel({ kind: 'cdp/keyboard', tabId: 1, result: { ...walk, stops: [{ ...stop, hidden: 'no' }] } })).toBe(false);
    expect(isWorkerToPanel({ kind: 'cdp/keyboard', tabId: 1, result: { ...walk, stops: Array.from({ length: 151 }, () => stop) } })).toBe(false);
    expect(isWorkerToPanel({ kind: 'cdp/keyboard', tabId: 1, result: { ...walk, tabbable: [1] } })).toBe(false);
    expect(isWorkerToPanel({ kind: 'cdp/keyboard', tabId: 1, result: { ...walk, stops: [{ ...stop, path: 'x'.repeat(601) }] } })).toBe(false);
  });
});

describe('reduced motion messages', () => {
  const item = { path: 'div:nth-child(1)', kind: 'css-animation', name: 'spin', infinite: true, durationMs: 0 };
  it('accepts a request that carries only the tab', () => {
    expect(isPanelToWorker({ kind: 'cdp/probe-motion', tabId: 1 })).toBe(true);
    expect(isPanelToWorker({ kind: 'cdp/probe-motion' })).toBe(false);
  });
  it('reads the lists the worker sends back, and bounds them', () => {
    expect(isWorkerToPanel({ kind: 'cdp/motion', tabId: 1, result: { before: [item], after: [] } })).toBe(true);
    expect(isWorkerToPanel({ kind: 'cdp/motion', tabId: 1, result: { before: [{ ...item, kind: 'other' }], after: [] } })).toBe(false);
    expect(isWorkerToPanel({ kind: 'cdp/motion', tabId: 1, result: { before: [{ ...item, infinite: 'yes' }], after: [] } })).toBe(false);
    expect(isWorkerToPanel({ kind: 'cdp/motion', tabId: 1, result: { before: Array.from({ length: 61 }, () => item), after: [] } })).toBe(false);
    expect(isWorkerToPanel({ kind: 'cdp/motion', tabId: 1, result: { before: [] } })).toBe(false);
  });
});

describe('forced colors messages', () => {
  const control = { path: 'button:nth-child(1)', tag: 'button', edge: 'fill' };
  it('accepts a request that carries only the tab', () => {
    expect(isPanelToWorker({ kind: 'cdp/probe-forced-colors', tabId: 1 })).toBe(true);
    expect(isPanelToWorker({ kind: 'cdp/probe-forced-colors' })).toBe(false);
  });
  it('reads the lists the worker sends back, and bounds them', () => {
    expect(isWorkerToPanel({ kind: 'cdp/forced-colors', tabId: 1, result: { normal: [control], forced: [] } })).toBe(true);
    expect(isWorkerToPanel({ kind: 'cdp/forced-colors', tabId: 1, result: { normal: [{ ...control, edge: 'glow' }], forced: [] } })).toBe(false);
    expect(isWorkerToPanel({ kind: 'cdp/forced-colors', tabId: 1, result: { normal: [{ ...control, tag: 5 }], forced: [] } })).toBe(false);
    expect(isWorkerToPanel({ kind: 'cdp/forced-colors', tabId: 1, result: { normal: Array.from({ length: 81 }, () => control), forced: [] } })).toBe(false);
    expect(isWorkerToPanel({ kind: 'cdp/forced-colors', tabId: 1, result: { normal: [] } })).toBe(false);
  });
});

describe('focus ring in a keyboard stop', () => {
  const stop = { index: 0, tag: 'a', role: null, label: 'Home', path: 'a:nth-child(1)', tabindex: null, rect: { x: 0, y: 0, width: 10, height: 10 }, hidden: false, offscreen: false, coveredPoints: 0, sampledPoints: 5, inFrame: false };
  const walk = (s: object) => ({ kind: 'cdp/keyboard', tabId: 1, result: { stops: [s], ended: 'cycle', tabbable: [], modalOpen: false } });
  it('is optional, and one of two words when present', () => {
    expect(isWorkerToPanel(walk(stop))).toBe(true);
    expect(isWorkerToPanel(walk({ ...stop, focusRing: 'shown' }))).toBe(true);
    expect(isWorkerToPanel(walk({ ...stop, focusRing: 'none' }))).toBe(true);
    expect(isWorkerToPanel(walk({ ...stop, focusRing: 'maybe' }))).toBe(false);
  });
});

describe('look at rest in a state probe', () => {
  const probe = { elementId: 'e', selector: '#a', group: 'g', kind: 'button', disabled: false, changes: { hover: [], 'focus-visible': [], active: [] } };
  it('is optional, and a string of reasonable length when present', () => {
    expect(isWorkerToPanel({ kind: 'cdp/states', tabId: 1, result: { probes: [probe], unresolved: 0 } })).toBe(true);
    expect(isWorkerToPanel({ kind: 'cdp/states', tabId: 1, result: { probes: [{ ...probe, look: 'a|b' }], unresolved: 0 } })).toBe(true);
    expect(isWorkerToPanel({ kind: 'cdp/states', tabId: 1, result: { probes: [{ ...probe, look: 5 }], unresolved: 0 } })).toBe(false);
    expect(isWorkerToPanel({ kind: 'cdp/states', tabId: 1, result: { probes: [{ ...probe, look: 'x'.repeat(2001) }], unresolved: 0 } })).toBe(false);
  });
});

describe('key handler messages', () => {
  const target = { path: 'div:nth-child(1)', tag: 'div', role: 'button', ownClick: true, ownKey: false, aboveClick: false, aboveKey: false };
  it('accepts a request that carries only the tab', () => {
    expect(isPanelToWorker({ kind: 'cdp/probe-listeners', tabId: 1 })).toBe(true);
    expect(isPanelToWorker({ kind: 'cdp/probe-listeners' })).toBe(false);
  });
  it('reads the list the worker sends back, and bounds it', () => {
    expect(isWorkerToPanel({ kind: 'cdp/listeners', tabId: 1, result: { targets: [target] } })).toBe(true);
    expect(isWorkerToPanel({ kind: 'cdp/listeners', tabId: 1, result: { targets: [{ ...target, role: 'tab' }] } })).toBe(false);
    expect(isWorkerToPanel({ kind: 'cdp/listeners', tabId: 1, result: { targets: [{ ...target, ownKey: 1 }] } })).toBe(false);
    expect(isWorkerToPanel({ kind: 'cdp/listeners', tabId: 1, result: { targets: Array.from({ length: 61 }, () => target) } })).toBe(false);
    expect(isWorkerToPanel({ kind: 'cdp/listeners', tabId: 1, result: {} })).toBe(false);
  });
});
