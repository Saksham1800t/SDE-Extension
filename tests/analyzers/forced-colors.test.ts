import { describe, expect, it } from 'vitest';
import { CONTROLS_EXPRESSION, probeForcedColors } from '../../src/background/cdp-forced-colors';
import type { Send } from '../../src/background/cdp-states';
import { analyzeForcedColors } from '../../src/analyzers/forced-colors';
import type { ControlEdge, ForcedControl } from '../../src/types/forced-colors';

const control = (path: string, edge: ControlEdge, tag = 'button'): ForcedControl => ({ path, tag, edge });

describe('which controls lose their edge', () => {
  it('flags a control whose edge was only a background or a shadow and has none left, as a heuristic', () => {
    const a = analyzeForcedColors({
      normal: [control('#a', 'fill'), control('#b', 'shadow', 'input[text]')],
      forced: [control('#a', 'none'), control('#b', 'fill', 'input[text]')],
    });
    expect(a.findings.map((f) => [f.path, f.edge, f.tag])).toEqual([
      ['#a', 'fill', 'button'],
      ['#b', 'shadow', 'input[text]'],
    ]);
    expect(a.findings[0]).toMatchObject({ severity: 'warning', confidence: 'heuristic' });
    expect(a.summary).toEqual({ controls: 2, relyOnColor: 2, lost: 2 });
  });

  it('says nothing about a control that keeps a border or an outline in forced colors', () => {
    const a = analyzeForcedColors({
      normal: [control('#a', 'fill'), control('#b', 'shadow'), control('#c', 'border')],
      forced: [control('#a', 'border'), control('#b', 'outline'), control('#c', 'border')],
    });
    expect(a.findings).toEqual([]);
    expect(a.summary).toEqual({ controls: 3, relyOnColor: 2, lost: 0 });
  });

  it('leaves out a control that looked like plain text to begin with', () => {
    const a = analyzeForcedColors({ normal: [control('#t', 'none')], forced: [control('#t', 'none')] });
    expect(a.findings).toEqual([]);
    expect(a.summary).toEqual({ controls: 1, relyOnColor: 0, lost: 0 });
  });

  it('skips a control that is not there any more, and lists each place once', () => {
    const a = analyzeForcedColors({ normal: [control('#gone', 'fill'), control('#a', 'fill'), control('#a', 'fill')], forced: [control('#a', 'none')] });
    expect(a.findings.map((f) => f.path)).toEqual(['#a']);
    expect(a.summary.relyOnColor).toBe(1);
  });

  it('lists at most ten, and says nothing for an empty page', () => {
    const many = Array.from({ length: 30 }, (_, i) => control(`#e${i}`, 'fill'));
    const a = analyzeForcedColors({ normal: many, forced: many.map((c) => ({ ...c, edge: 'none' as const })) });
    expect(a.findings).toHaveLength(10);
    expect(a.summary).toEqual({ controls: 30, relyOnColor: 30, lost: 30 });
    expect(analyzeForcedColors({ normal: [], forced: [] })).toEqual({ findings: [], summary: { controls: 0, relyOnColor: 0, lost: 0 } });
  });
});

describe('looking through the debugger', () => {
  const page = (normal: unknown, forced: unknown, o: { failOn?: string; active?: boolean } = {}) => {
    const log: string[] = [];
    let reads = 0;
    const send: Send = async (method, params = {}) => {
      log.push(method === 'Emulation.setEmulatedMedia' ? `media ${JSON.stringify(params.features)}` : method);
      if (method === o.failOn) throw new Error('boom');
      if (method === 'Runtime.evaluate' && params.expression === CONTROLS_EXPRESSION) return { result: { value: ++reads === 1 ? normal : forced } };
      if (method === 'Runtime.evaluate' && String(params.expression).includes('forced-colors: active')) return { result: { value: o.active ?? true } };
      return {};
    };
    return { send, log };
  };

  it('reads once as the page is and once with forced colors asked for, then puts the setting back', async () => {
    const p = page([control('#a', 'fill')], [control('#a', 'none')]);
    const r = await probeForcedColors(p.send);
    expect(r.normal).toHaveLength(1);
    expect(r.forced[0]!.edge).toBe('none');
    expect(p.log.filter((l) => l.startsWith('media'))).toEqual(['media [{"name":"forced-colors","value":"active"}]', 'media []']);
  });

  it('refuses to report when the browser did not switch to forced colors, and still puts the setting back', async () => {
    const p = page([control('#a', 'fill')], [control('#a', 'fill')], { active: false });
    await expect(probeForcedColors(p.send)).rejects.toThrow(/forced colors/);
    expect(p.log.at(-1)).toBe('media []');
  });

  it('puts the setting back when a read fails', async () => {
    const p = page([control('#a', 'fill')], null);
    await expect(probeForcedColors(p.send)).rejects.toThrow();
    expect(p.log.at(-1)).toBe('media []');
    const q = page([], [], { failOn: 'Emulation.setEmulatedMedia' });
    await expect(probeForcedColors(q.send)).rejects.toThrow('boom');
  });

  it('masks the positions it reports', async () => {
    const r = await probeForcedColors(page([control('div#8f14e45fceea167a5a36dedd4bea2543', 'fill')], []).send);
    expect(r.normal[0]!.path).toContain('REDACTED');
  });

  it('reads the page with a script that only looks', () => {
    expect(CONTROLS_EXPRESSION).not.toMatch(/\.click\(|\.focus\(|\.blur\(|\.style\b|\.value\s*=|setAttribute|dispatchEvent|\.submit\(|\.remove\(/);
    expect(CONTROLS_EXPRESSION).toContain('getComputedStyle');
  });
});
