import { describe, expect, it } from 'vitest';
import { planChunks, planPhasedChunks } from '../../src/content/axe-chunks';

interface N {
  id: string;
  kids: N[];
}
const n = (id: string, ...kids: N[]): N => ({ id, kids });
const leaves = (prefix: string, count: number): N[] => Array.from({ length: count }, (_, i) => n(`${prefix}${i}`));
const kids = (x: N) => x.kids;
const ids = (chunks: N[][]) => chunks.map((c) => c.map((x) => x.id));

describe('planChunks', () => {
  it('puts a small tree in a single chunk', () => {
    const root = n('root', ...leaves('a', 3));
    const plan = planChunks(root, kids, 10);
    expect(ids(plan.chunks)).toEqual([['root']]);
    expect(plan.chunkSizes).toEqual([4]);
    expect(plan.containers).toEqual([]);
  });

  it('descends into an oversized root and packs its children', () => {
    const root = n('root', ...leaves('a', 10));
    const plan = planChunks(root, kids, 4);
    expect(plan.containers.map((c) => c.id)).toEqual(['root']);
    expect(ids(plan.chunks)).toEqual([['a0', 'a1', 'a2', 'a3'], ['a4', 'a5', 'a6', 'a7'], ['a8', 'a9']]);
    expect(plan.chunkSizes).toEqual([4, 4, 2]);
  });

  it('never exceeds the chunk size and covers every node exactly once, except containers', () => {
    const root = n('root', n('a', ...leaves('a', 5)), n('b', ...leaves('b', 7)), ...leaves('c', 6), n('d', n('e', ...leaves('e', 9))));
    const total = (x: N): number => 1 + x.kids.reduce((s, k) => s + total(k), 0);
    const plan = planChunks(root, kids, 8);
    expect(plan.chunkSizes.every((s) => s <= 8)).toBe(true);
    const covered = plan.chunks.flat().reduce((s, x) => s + total(x), 0);
    expect(covered + plan.containers.length).toBe(total(root));
  });

  it('keeps document order', () => {
    const root = n('root', n('x', ...leaves('x', 3)), n('y', ...leaves('y', 3)), n('z', ...leaves('z', 3)));
    const order = planChunks(root, kids, 5).chunks.flat().map((x) => x.id);
    expect(order).toEqual(['x', 'y', 'z']);
  });

  it('reports every oversized node on the way down as a container', () => {
    const root = n('root', n('mid', ...leaves('a', 6)), n('small', ...leaves('s', 1)));
    const plan = planChunks(root, kids, 4);
    expect(plan.containers.map((c) => c.id)).toEqual(['root', 'mid']);
    expect(plan.chunks.flat().map((x) => x.id)).toContain('small');
  });

  it('handles a single node and deep chains without overflowing the stack', () => {
    expect(ids(planChunks(n('only'), kids, 1).chunks)).toEqual([['only']]);
    let deep = n('leaf');
    for (let i = 0; i < 20_000; i++) deep = n(`d${i}`, deep);
    const plan = planChunks(deep, kids, 30_000);
    expect(plan.chunks).toHaveLength(1);
    expect(plan.chunkSizes[0]).toBe(20_001);
  });
});

describe('planPhasedChunks', () => {
  const page = () => n('body', n('header', ...leaves('h', 3)), ...Array.from({ length: 6 }, (_, i) => n(`card${i}`, ...leaves(`c${i}-`, 4))));
  const onScreen = (x: N) => ['body', 'header', 'card0', 'card1'].includes(x.id);

  it('puts the units that are on screen in the priority plan and the others in the rest plan', () => {
    const plan = planPhasedChunks(page(), kids, 10, onScreen);
    expect(ids(plan.priority.chunks)).toEqual([['header', 'card0'], ['card1']]);
    expect(ids(plan.rest.chunks)).toEqual([['card2', 'card3'], ['card4', 'card5']]);
  });

  it('classifies a container by the same test as a unit', () => {
    const plan = planPhasedChunks(page(), kids, 10, onScreen); // body (size 1+4+30) is oversized
    expect(plan.priority.containers.map((c) => c.id)).toEqual(['body']);
    expect(plan.rest.containers).toEqual([]);
    const offscreen = planPhasedChunks(page(), kids, 10, () => false);
    expect(offscreen.priority.containers).toEqual([]);
    expect(offscreen.rest.containers.map((c) => c.id)).toEqual(['body']);
  });

  it('together the two plans hold exactly the nodes planChunks does, each once', () => {
    const whole = planChunks(page(), kids, 10);
    const phased = planPhasedChunks(page(), kids, 10, onScreen);
    const all = (p: { chunks: N[][]; containers: N[] }) => [...p.chunks.flat(), ...p.containers].map((x) => x.id).sort();
    expect([...all(phased.priority), ...all(phased.rest)].sort()).toEqual(all(whole));
  });

  it('never exceeds the chunk size in either plan', () => {
    const plan = planPhasedChunks(page(), kids, 10, onScreen);
    for (const p of [plan.priority, plan.rest]) for (const s of p.chunkSizes) expect(s).toBeLessThanOrEqual(10);
  });

  it('asks the test once per unit root and per container, not per node', () => {
    const asked: string[] = [];
    planPhasedChunks(page(), kids, 10, (x) => (asked.push(x.id), true));
    expect(asked).toEqual(expect.arrayContaining(['body', 'header', 'card0']));
    expect(asked.some((id) => id.startsWith('c0-'))).toBe(false);
    expect(asked.length).toBeLessThan(10);
  });

  it('everything on screen: the rest plan is empty; nothing on screen: the priority plan is empty', () => {
    const all = planPhasedChunks(page(), kids, 10, () => true);
    expect(all.rest.chunks).toEqual([]);
    const none = planPhasedChunks(page(), kids, 10, () => false);
    expect(none.priority.chunks).toEqual([]);
  });
});
