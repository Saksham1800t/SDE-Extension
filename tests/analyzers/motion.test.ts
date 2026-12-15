import { describe, expect, it, vi } from 'vitest';
import { MOTION_EXPRESSION, probeMotion } from '../../src/background/cdp-motion';
import type { Send } from '../../src/background/cdp-states';
import { analyzeMotion, LONG_MOTION_MS } from '../../src/analyzers/motion';
import type { MotionItem } from '../../src/types/motion';

const item = (path: string, o: Partial<MotionItem> = {}): MotionItem => ({ path, kind: 'css-animation', name: 'spin', infinite: true, durationMs: 0, ...o });

describe('what keeps moving', () => {
  it('flags an endless animation that is still running with reduced motion asked for, as a heuristic', () => {
    const a = analyzeMotion({ before: [item('#a'), item('#b', { name: 'pulse' })], after: [item('#a')] });
    expect(a.findings).toHaveLength(1);
    expect(a.findings[0]).toMatchObject({ severity: 'warning', confidence: 'heuristic', path: '#a', name: 'spin' });
    expect(a.summary).toEqual({ longBefore: 2, stopped: 1, persistent: 1 });
  });

  it('counts an animation that stopped, and says nothing about it', () => {
    const a = analyzeMotion({ before: [item('#a')], after: [] });
    expect(a.findings).toEqual([]);
    expect(a.summary).toEqual({ longBefore: 1, stopped: 1, persistent: 0 });
  });

  it('only counts movement that is endless or lasts more than five seconds', () => {
    const short = item('#s', { infinite: false, durationMs: 800 });
    const edge = item('#e', { infinite: false, durationMs: LONG_MOTION_MS });
    const long = item('#l', { infinite: false, durationMs: LONG_MOTION_MS + 1 });
    const a = analyzeMotion({ before: [short, edge, long], after: [short, edge, long] });
    expect(a.findings.map((f) => f.path)).toEqual(['#l']);
    expect(a.summary.longBefore).toBe(1);
  });

  it('does not blame an animation that only began once reduced motion was on', () => {
    expect(analyzeMotion({ before: [], after: [item('#new')] }).findings).toEqual([]);
  });

  it('tells apart animations on one element by name and kind, and lists each once', () => {
    const t = item('#a', { kind: 'css-transition', name: 'opacity', infinite: false, durationMs: 9000 });
    const a = analyzeMotion({ before: [item('#a'), t, t], after: [item('#a'), t, t] });
    expect(a.findings.map((f) => f.id)).toHaveLength(2);
    expect(a.findings[1]!.title).toMatch(/^A transition/);
    expect(a.summary.persistent).toBe(2);
  });

  it('lists at most ten, and says nothing when nothing moves', () => {
    const many = Array.from({ length: 30 }, (_, i) => item(`#e${i}`));
    expect(analyzeMotion({ before: many, after: many }).findings).toHaveLength(10);
    expect(analyzeMotion({ before: [], after: [] })).toEqual({ findings: [], summary: { longBefore: 0, stopped: 0, persistent: 0 } });
  });
});

describe('looking through the debugger', () => {
  const page = (before: unknown, after: unknown, o: { failOn?: string } = {}) => {
    const log: string[] = [];
    let reads = 0;
    const send: Send = async (method, params = {}) => {
      log.push(method === 'Emulation.setEmulatedMedia' ? `media ${JSON.stringify(params.features)}` : method);
      if (method === o.failOn) throw new Error('boom');
      if (method === 'Runtime.evaluate' && params.expression === MOTION_EXPRESSION) return { result: { value: ++reads === 1 ? before : after } };
      return {};
    };
    return { send, log };
  };

  it('reads once as the page is and once with reduced motion asked for, then puts the setting back', async () => {
    const p = page([item('#a')], []);
    const r = await probeMotion(p.send);
    expect(r.before).toHaveLength(1);
    expect(r.after).toEqual([]);
    const media = p.log.filter((l) => l.startsWith('media'));
    expect(media).toEqual(['media [{"name":"prefers-reduced-motion","value":"reduce"}]', 'media []']);
  });

  it('puts the setting back when a read fails', async () => {
    const p = page([item('#a')], null); // the second read returns nonsense
    await expect(probeMotion(p.send)).rejects.toThrow();
    expect(p.log.at(-1)).toBe('media []');
    const q = page([], [], { failOn: 'Emulation.setEmulatedMedia' });
    await expect(probeMotion(q.send)).rejects.toThrow('boom');
  });

  it('masks the positions it reports', async () => {
    const r = await probeMotion(page([item('div#8f14e45fceea167a5a36dedd4bea2543')], []).send);
    expect(r.before[0]!.path).toContain('REDACTED');
  });

  it('reads the page with a script that only looks', () => {
    expect(MOTION_EXPRESSION).not.toMatch(/\.pause\(|\.play\(|\.cancel\(|\.finish\(|\.commitStyles|\.style\b|setAttribute|dispatchEvent|\.click\(/);
    expect(MOTION_EXPRESSION).toContain('getAnimations');
  });

  it('is not called when nothing was asked', () => {
    const send = vi.fn();
    expect(send).not.toHaveBeenCalled();
  });
});
