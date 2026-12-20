import { describe, expect, it } from 'vitest';
import { ACTIVE_EXPRESSION, BLUR_ACTIVE_EXPRESSION, FOCUS_EXPRESSION, TABBABLE_EXPRESSION, UNFOCUSED_FUNCTION, walkKeyboard } from '../../src/background/cdp-keyboard';
import type { Send } from '../../src/background/cdp-states';
import { analyzeWalk, stopName } from '../../src/analyzers/keyboard-walk';
import { MAX_WALK_STOPS, type KeyboardWalk, type KeyStop } from '../../src/types/keyboard';

const raw = (path: string, o: Partial<Omit<KeyStop, 'index'>> = {}): Omit<KeyStop, 'index'> => ({
  tag: 'button', role: null, label: path, path, tabindex: null, rect: { x: 0, y: 0, width: 80, height: 30 }, hidden: false, offscreen: false, coveredPoints: 0, sampledPoints: 5, inFrame: false, ...o,
});
const stop = (path: string, index: number, o: Partial<KeyStop> = {}): KeyStop => ({ ...raw(path), index, ...o });
const walk = (o: Partial<KeyboardWalk> = {}): KeyboardWalk => ({ stops: [], ended: 'cycle', tabbable: [], modalOpen: false, ...o });

// ---- a page that answers the way the debugger would ---------------------------------------------------------------------------

type Step = Omit<KeyStop, 'index'> | null;

/** `order` is where focus is after the 1st, 2nd, ... Tab. Past its end, focus stays where it was. */
function fakePage(order: Step[], opts: { tabbable?: string[]; modalOpen?: boolean; failOn?: string; noNode?: boolean; unfocused?: Record<string, { path: string; look: string } | 'throw'> } = {}) {
  const log: string[] = [];
  let presses = 0;
  const send: Send = async (method, params = {}) => {
    log.push(method === 'Runtime.evaluate' ? `eval ${String(params.expression).slice(0, 24)}` : method === 'Input.dispatchKeyEvent' ? `key ${params.type} ${params.key}` : method);
    if (method === opts.failOn) throw new Error('boom');
    if (method === 'Input.dispatchKeyEvent') {
      if (params.type === 'rawKeyDown') presses++;
      return {};
    }
    if (method === 'Runtime.evaluate') {
      const e = params.expression;
      if (e === FOCUS_EXPRESSION) return { result: { value: order[Math.min(presses, order.length) - 1] } };
      if (e === TABBABLE_EXPRESSION) return { result: { value: { tabbable: opts.tabbable ?? [], modalOpen: opts.modalOpen ?? false } } };
      if (e === ACTIVE_EXPRESSION) {
        const at = order[Math.min(presses, order.length) - 1];
        return { result: at && opts.unfocused ? { objectId: `h:${at.path}`, subtype: 'node' } : {} };
      }
      if (e === 'document.activeElement') return { result: opts.noNode ? { subtype: 'null' } : { objectId: 'obj-1', subtype: 'node' } };
      if (e === '({ x: window.scrollX, y: window.scrollY })') return { result: { value: { x: 0, y: 30 } } };
      return { result: {} };
    }
    if (method === 'Runtime.callFunctionOn' && params.functionDeclaration === UNFOCUSED_FUNCTION) {
      const answer = opts.unfocused?.[String(params.objectId).slice(2)];
      if (answer === 'throw') throw new Error('gone');
      return { result: { value: answer } };
    }
    return {};
  };
  return { send, log, presses: () => presses };
}

describe('pressing Tab through a page', () => {
  it('records each stop in order and ends when focus has been all the way round', async () => {
    const p = fakePage([raw('a'), raw('b'), raw('c'), raw('a')], { tabbable: ['a', 'b', 'c'] });
    const w = await walkKeyboard(p.send);
    expect(w.stops.map((s) => s.path)).toEqual(['a', 'b', 'c']);
    expect(w.stops.map((s) => s.index)).toEqual([0, 1, 2]);
    expect(w.ended).toBe('cycle');
    expect(w.tabbable).toEqual(['a', 'b', 'c']);
  });

  it('sends real Tab key events: a key down and a key up for each', async () => {
    const p = fakePage([raw('a'), raw('b'), raw('a')]);
    await walkKeyboard(p.send);
    const keys = p.log.filter((l) => l.startsWith('key '));
    expect(keys.slice(0, 2)).toEqual(['key rawKeyDown Tab', 'key keyUp Tab']);
    expect(keys).toHaveLength(p.presses() * 2);
  });

  it('goes on once when focus leaves the page, so the top of the page is seen, and ends when it leaves again', async () => {
    const p = fakePage([raw('mid1'), raw('mid2'), null, raw('top'), raw('mid1')]);
    const w = await walkKeyboard(p.send);
    expect(w.stops.map((s) => s.path)).toEqual(['mid1', 'mid2', 'top']);
    expect(w.ended).toBe('cycle');
    const gone = await walkKeyboard(fakePage([raw('a'), null, null]).send);
    expect(gone.ended).toBe('left-page');
    expect(gone.stops).toHaveLength(1);
  });

  it('calls it stuck when Tab twice in a row does not move focus', async () => {
    const w = await walkKeyboard(fakePage([raw('a'), raw('editor'), raw('editor'), raw('editor')], { tabbable: ['a', 'editor', 'z'] }).send);
    expect(w.ended).toBe('stuck');
    expect(w.stops.map((s) => s.path)).toEqual(['a', 'editor']);
  });

  it('does not call a page with a single tab stop stuck', async () => {
    const w = await walkKeyboard(fakePage([raw('only'), raw('only'), raw('only')], { tabbable: ['only'] }).send);
    expect(w.ended).toBe('cycle');
  });

  it('does not call it stuck while focus moves around inside a frame', async () => {
    const frame = raw('frame', { tag: 'iframe', inFrame: true });
    const w = await walkKeyboard(fakePage([raw('a'), frame, frame, frame, raw('b'), raw('a')], { tabbable: ['a', 'frame', 'b'] }).send);
    expect(w.ended).toBe('cycle');
    expect(w.stops.map((s) => s.path)).toEqual(['a', 'frame', 'b']);
  });

  it('stops at the cap', async () => {
    const many = Array.from({ length: MAX_WALK_STOPS + 20 }, (_, i) => raw(`e${i}`));
    const w = await walkKeyboard(fakePage(many).send);
    expect(w.ended).toBe('limit');
    expect(w.stops).toHaveLength(MAX_WALK_STOPS);
  });

  it('masks what it reports', async () => {
    const w = await walkKeyboard(fakePage([raw('div:nth-child(1) > a:nth-child(2)', { label: 'mail jane.doe@example.com' }), raw('b'), raw('div:nth-child(1) > a:nth-child(2)', {})], { tabbable: ['x#8f14e45fceea167a5a36dedd4bea2543'] }).send);
    expect(w.stops[0]!.label).not.toContain('jane.doe');
    expect(w.tabbable[0]).toContain('REDACTED');
  });

  it('puts focus, scroll and focus emulation back, and always does when it fails', async () => {
    const ok = fakePage([raw('a'), raw('b'), raw('a')]);
    await walkKeyboard(ok.send);
    expect(ok.log.at(-1)).toBe('Emulation.setFocusEmulationEnabled');
    for (const l of ['Runtime.callFunctionOn', 'Runtime.releaseObject']) expect(ok.log).toContain(l);
    expect(ok.log.indexOf('Runtime.callFunctionOn')).toBeLessThan(ok.log.indexOf('Runtime.releaseObject'));
    expect(ok.log.filter((l) => l.startsWith('eval window.scrollTo'))).toHaveLength(1);

    const bad = fakePage([raw('a')], { failOn: 'Input.dispatchKeyEvent' });
    await expect(walkKeyboard(bad.send)).rejects.toThrow('boom');
    expect(bad.log.at(-1)).toBe('Emulation.setFocusEmulationEnabled');
    expect(bad.log).toContain('Runtime.releaseObject');
  });

  it('does not try to refocus the page itself when nothing had focus', async () => {
    const p = fakePage([raw('a'), raw('b'), raw('a')], { noNode: true });
    await walkKeyboard(p.send);
    expect(p.log).not.toContain('Runtime.callFunctionOn');
  });

  it('reads the page with scripts that only look: no assignments to the page, no clicks, no typing', () => {
    for (const expression of [FOCUS_EXPRESSION, TABBABLE_EXPRESSION, ACTIVE_EXPRESSION, UNFOCUSED_FUNCTION]) {
      expect(expression).not.toMatch(/\.click\(|\.focus\(|\.value\s*=|dispatchEvent|innerHTML|\.submit\(|\.value\b/);
    }
  });
});

describe('comparing each stop with and without focus', () => {
  const withLook = (path: string, look: string) => raw(path, { look } as Partial<Omit<KeyStop, 'index'>>);

  it('says a ring is shown when the element looks different once focus is taken off, and none when it looks the same', async () => {
    const p = fakePage([withLook('a', 'ring'), withLook('b', 'plain'), withLook('a', 'ring')], {
      unfocused: { a: { path: 'a', look: 'no ring' }, b: { path: 'b', look: 'plain' } },
    });
    const w = await walkKeyboard(p.send);
    expect(w.stops.map((s) => [s.path, s.focusRing])).toEqual([['a', 'shown'], ['b', 'none']]);
    expect(w.stops.every((s) => !('look' in s))).toBe(true); // the look is for comparing only
    const blur = p.log.indexOf(`eval ${BLUR_ACTIVE_EXPRESSION.slice(0, 24)}`);
    expect(blur).toBeGreaterThan(-1);
    expect(blur).toBeLessThan(p.log.indexOf('Runtime.callFunctionOn')); // focus comes off before anything is read without it
  });

  it('takes focus off before reading, and puts focus back afterwards', async () => {
    const p = fakePage([withLook('a', 'x'), withLook('b', 'y'), withLook('a', 'x')], { unfocused: { a: { path: 'a', look: 'z' }, b: { path: 'b', look: 'z' } } });
    await walkKeyboard(p.send);
    const calls = p.log.filter((l) => l === 'Runtime.callFunctionOn');
    expect(calls.length).toBeGreaterThanOrEqual(2);
    expect(p.log.at(-1)).toBe('Emulation.setFocusEmulationEnabled');
    expect(p.log).toContain('Runtime.releaseObjectGroup');
    expect(BLUR_ACTIVE_EXPRESSION).toContain('.blur()');
  });

  it('does not compare a stop that cannot be seen, is in a frame, or whose element changed under it', async () => {
    const unfocused = { h: { path: 'h', look: 'z' }, f: { path: 'f', look: 'z' }, m: { path: 'other', look: 'z' } };
    const p = fakePage([withLook('h', 'x'), { ...withLook('f', 'x'), inFrame: true }, { ...withLook('hid', 'x'), hidden: true }, withLook('m', 'x'), withLook('h', 'x')], { unfocused });
    const w = await walkKeyboard(p.send);
    expect(w.stops.map((s) => s.focusRing)).toEqual(['shown', undefined, undefined, undefined]);
  });

  it('carries on when the page will not say, and without a look nothing is compared', async () => {
    const p = fakePage([withLook('a', 'x'), withLook('b', 'y'), withLook('a', 'x')], { unfocused: { a: 'throw', b: { path: 'b', look: 'y' } } });
    const w = await walkKeyboard(p.send);
    expect(w.stops.map((s) => s.focusRing)).toEqual([undefined, 'none']);
    const bare = await walkKeyboard(fakePage([raw('a'), raw('b'), raw('a')], { unfocused: { a: { path: 'a', look: 'z' } } }).send);
    expect(bare.stops.map((s) => s.focusRing)).toEqual([undefined, undefined]);
  });
});

// ---- from a walk to findings ----------------------------------------------------------------------------------------------------

describe('findings', () => {
  it('reports focus that stopped moving as a critical, likely trap, on the element it stuck on', () => {
    const { findings } = analyzeWalk(walk({ ended: 'stuck', stops: [stop('a', 0), stop('editor', 1, { label: 'Notes', tag: 'textarea' })] }));
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ kind: 'keyboard-trap', severity: 'critical', confidence: 'likely', path: 'editor' });
    expect(findings[0]!.title).toContain('Notes');
  });

  it('reports an element covered at every point checked, but not one that is only partly covered', () => {
    const covered = stop('a', 0, { coveredPoints: 5, sampledPoints: 5 });
    const partly = stop('b', 1, { coveredPoints: 3, sampledPoints: 5 });
    const none = stop('c', 2, { coveredPoints: 0, sampledPoints: 0 }); // nothing of it inside the window to check
    const { findings } = analyzeWalk(walk({ stops: [covered, partly, none] }));
    expect(findings.map((f) => [f.kind, f.path])).toEqual([['focus-obscured', 'a']]);
    expect(findings[0]).toMatchObject({ severity: 'warning', confidence: 'likely' });
  });

  it('reports focus on something unseen as a heuristic, and says which kind', () => {
    const { findings } = analyzeWalk(walk({ stops: [stop('h', 0, { hidden: true }), stop('o', 1, { offscreen: true })] }));
    expect(findings.map((f) => f.kind)).toEqual(['focus-hidden', 'focus-hidden']);
    expect(findings.every((f) => f.confidence === 'heuristic')).toBe(true);
    expect(findings[0]!.explanation).toMatch(/no size|hidden/);
    expect(findings[1]!.explanation).toMatch(/outside the window/);
  });

  it('does not judge what is inside a frame', () => {
    expect(analyzeWalk(walk({ stops: [stop('f', 0, { inFrame: true, hidden: true, coveredPoints: 5 })] })).findings).toEqual([]);
  });

  it('lists tabbable elements that were never reached, once, when the walk went all the way round', () => {
    const w = walk({ stops: [stop('a', 0), stop('c', 1)], tabbable: ['a', 'b', 'c', 'd'] });
    const { findings, summary } = analyzeWalk(w);
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ kind: 'not-reached', severity: 'info', confidence: 'heuristic', path: 'b', more: 1 });
    expect(findings[0]!.title).toContain('2 elements');
    expect(summary).toEqual({ stops: 2, ended: 'cycle', tabbable: 4, notReached: 2, focusRing: { compared: 0, missing: 0 } });
  });

  it('does not list what was not reached when the walk was cut short or a dialog is open', () => {
    const base = { stops: [stop('a', 0)], tabbable: ['a', 'b'] };
    expect(analyzeWalk(walk({ ...base, ended: 'limit' })).findings).toEqual([]);
    expect(analyzeWalk(walk({ ...base, ended: 'stuck' })).findings.filter((f) => f.kind === 'not-reached')).toEqual([]);
    expect(analyzeWalk(walk({ ...base, modalOpen: true })).findings).toEqual([]);
  });

  it('reports a stop that looks the same with focus on it, as likely, and counts the ones compared', () => {
    const stops = [stop('a', 0, { focusRing: 'shown' }), stop('b', 1, { focusRing: 'none', label: 'Close' }), stop('c', 2)];
    const { findings, summary } = analyzeWalk(walk({ stops, tabbable: ['a', 'b', 'c'] }));
    expect(findings.map((f) => [f.kind, f.path])).toEqual([['no-focus-ring', 'b']]);
    expect(findings[0]).toMatchObject({ severity: 'warning', confidence: 'likely' });
    expect(findings[0]!.title).toContain('Close');
    expect(summary.focusRing).toEqual({ compared: 2, missing: 1 });
  });

  it('does not report a missing ring on what cannot be seen or is in a frame, and names at most ten', () => {
    const odd = [stop('h', 0, { focusRing: 'none', hidden: true }), stop('o', 1, { focusRing: 'none', offscreen: true }), stop('f', 2, { focusRing: 'none', inFrame: true })];
    expect(analyzeWalk(walk({ stops: odd })).findings.filter((f) => f.kind === 'no-focus-ring')).toEqual([]);
    const many = Array.from({ length: 14 }, (_, i) => stop(`e${i}`, i, { focusRing: 'none' }));
    const a = analyzeWalk(walk({ stops: many, tabbable: many.map((s) => s.path) }));
    expect(a.findings.filter((f) => f.kind === 'no-focus-ring')).toHaveLength(10);
    expect(a.summary.focusRing).toEqual({ compared: 14, missing: 14 });
  });

  it('has nothing to say about a healthy page', () => {
    const { findings, summary } = analyzeWalk(walk({ stops: [stop('a', 0), stop('b', 1)], tabbable: ['a', 'b'] }));
    expect(findings).toEqual([]);
    expect(summary.notReached).toBe(0);
  });

  it('names a stop by its label, falling back to its role or tag', () => {
    expect(stopName({ tag: 'a', role: null, label: 'Home' })).toBe('a “Home”');
    expect(stopName({ tag: 'div', role: 'button', label: '' })).toBe('button');
    expect(stopName({ tag: 'a', role: null, label: '' })).toBe('a');
  });
});
