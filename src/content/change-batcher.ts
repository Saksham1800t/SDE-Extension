// Decides when a changing page is read again (PLAN §9.3). Pure apart from the timers it is given.
//
// Changes are collected until the page has been quiet for `debounceMs`, and never held longer than `maxWaitMs`. While a batch is
// being read, further changes wait for the next one. A page that keeps changing faster than it can be read, or never goes quiet, is
// given up on: `onBusy` is told once and nothing more is read until the batcher is reset.

export interface BatcherOptions<T> {
  debounceMs: number;
  maxWaitMs: number;
  /** This many batches in a row that could not keep up, and the page counts as busy. */
  busyLimit: number;
  flush: (items: Set<T>) => Promise<void>;
  onBusy: () => void;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

export interface Batcher<T> {
  add(item: T): void;
  /** Forget what is waiting and start counting afresh. */
  reset(): void;
  readonly paused: boolean;
}

export function createBatcher<T>(o: BatcherOptions<T>): Batcher<T> {
  const now = o.now ?? (() => performance.now());
  const setTimer = o.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const clearTimer = o.clearTimer ?? ((h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>));
  let pending = new Set<T>();
  let timer: unknown = null;
  let firstAt: number | null = null;
  let lastAt = 0;
  let running = false;
  let paused = false;
  let strikes = 0;
  let generation = 0;

  const stopTimer = () => {
    if (timer !== null) clearTimer(timer);
    timer = null;
  };

  const schedule = () => {
    stopTimer();
    const t = now();
    firstAt ??= t;
    timer = setTimer(() => void fire(), Math.max(0, Math.min(lastAt + o.debounceMs, firstAt + o.maxWaitMs) - t));
  };

  const fire = async () => {
    timer = null;
    const items = pending;
    // Never quiet long enough: it was the maximum wait that ran out, not the debounce.
    const forced = now() - lastAt < o.debounceMs;
    pending = new Set();
    firstAt = null;
    running = true;
    const mine = generation;
    try {
      await o.flush(items);
    } finally {
      if (mine === generation) {
        running = false;
        strikes = forced || pending.size > 0 ? strikes + 1 : 0;
        if (strikes >= o.busyLimit) {
          paused = true;
          pending = new Set();
          o.onBusy();
        } else if (pending.size > 0) schedule();
      }
    }
  };

  return {
    add(item: T): void {
      if (paused) return;
      pending.add(item);
      lastAt = now();
      if (!running) schedule();
    },
    reset(): void {
      generation++;
      stopTimer();
      pending = new Set();
      firstAt = null;
      running = false;
      paused = false;
      strikes = 0;
    },
    get paused() {
      return paused;
    },
  };
}

/** The changed elements that are not inside another changed element, so no part of the page is read twice. */
export function outermost<T>(items: Iterable<T>, parentOf: (item: T) => T | null): T[] {
  const set = new Set(items);
  return [...set].filter((item) => {
    for (let p = parentOf(item); p; p = parentOf(p)) if (set.has(p)) return false;
    return true;
  });
}
