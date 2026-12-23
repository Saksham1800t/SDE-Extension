import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBatcher, outermost } from '../../src/content/change-batcher';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const make = (flush: (items: Set<string>) => Promise<void> = async () => undefined) => {
  const batches: string[][] = [];
  const onBusy = vi.fn();
  const batcher = createBatcher<string>({
    debounceMs: 400, maxWaitMs: 2000, busyLimit: 3, onBusy, now: () => Date.now(),
    flush: async (items) => {
      batches.push([...items]);
      await flush(items);
    },
  });
  return { batcher, batches, onBusy };
};

describe('change batcher', () => {
  it('waits until the page has been quiet, and reads each changed thing once', async () => {
    const { batcher, batches } = make();
    batcher.add('a');
    await vi.advanceTimersByTimeAsync(300);
    batcher.add('b');
    batcher.add('a');
    await vi.advanceTimersByTimeAsync(399);
    expect(batches).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(batches).toEqual([['a', 'b']]);
  });

  it('does not hold changes longer than the maximum wait', async () => {
    const { batcher, batches } = make();
    for (let i = 0; i < 20; i++) {
      batcher.add(`n${i}`);
      await vi.advanceTimersByTimeAsync(100);
    }
    expect(batches).toHaveLength(1);
    expect(batches[0]!.length).toBeGreaterThanOrEqual(19);
  });

  it('keeps what arrives during a read for the next one', async () => {
    let release!: () => void;
    const { batcher, batches } = make(() => new Promise<void>((r) => (release = r)));
    batcher.add('a');
    await vi.advanceTimersByTimeAsync(400);
    batcher.add('b');
    await vi.advanceTimersByTimeAsync(5000);
    expect(batches).toEqual([['a']]); // still reading
    release();
    await vi.advanceTimersByTimeAsync(400);
    expect(batches).toEqual([['a'], ['b']]);
  });

  it('gives up on a page that never goes quiet, once, and takes nothing more', async () => {
    const { batcher, batches, onBusy } = make();
    for (let i = 0; i < 100; i++) {
      batcher.add(`n${i}`);
      await vi.advanceTimersByTimeAsync(100);
    }
    expect(batches).toHaveLength(3);
    expect(onBusy).toHaveBeenCalledTimes(1);
    expect(batcher.paused).toBe(true);
    batcher.add('later');
    await vi.advanceTimersByTimeAsync(5000);
    expect(batches).toHaveLength(3);
  });

  it('a quiet read clears the count, and reset starts afresh', async () => {
    const { batcher, batches, onBusy } = make();
    for (let round = 0; round < 6; round++) {
      batcher.add('a');
      await vi.advanceTimersByTimeAsync(1000);
    }
    expect(batches).toHaveLength(6);
    expect(onBusy).not.toHaveBeenCalled();
    batcher.add('b');
    batcher.reset();
    await vi.advanceTimersByTimeAsync(5000);
    expect(batches).toHaveLength(6);
  });
});

describe('outermost', () => {
  const parent: Record<string, string | null> = { html: null, main: 'html', card: 'main', title: 'card', aside: 'html' };
  const of = (items: string[]) => outermost(items, (i) => parent[i] ?? null);
  it('drops what is already inside another changed element', () => {
    expect(of(['title', 'card', 'aside'])).toEqual(['card', 'aside']);
    expect(of(['title', 'main', 'card'])).toEqual(['main']);
    expect(of(['title', 'html', 'aside'])).toEqual(['html']);
    expect(of([])).toEqual([]);
  });
});
