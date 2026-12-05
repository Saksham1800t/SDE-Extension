// Cooperative yielding for long DOM work (RULES.md: yield every ~8 ms). PLAN §4, §9.1.

type SchedulerLike = { yield?: () => Promise<void> };

/** scheduler.yield() on Chrome >= 129; MessageChannel fallback (macrotask, no timer clamping). */
export function yieldToMain(): Promise<void> {
  const scheduler = (globalThis as { scheduler?: SchedulerLike }).scheduler;
  if (scheduler?.yield) return scheduler.yield();
  return new Promise<void>((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      resolve();
    };
    port2.postMessage(null);
  });
}

/** Tracks time since the last yield; call `tick()` once per unit of work. */
export class TimeSlicer {
  private sliceStart: number;
  yields = 0;

  constructor(
    private readonly budgetMs: number,
    private readonly now: () => number = () => performance.now(),
    private readonly yielder: () => Promise<void> = yieldToMain,
  ) {
    this.sliceStart = this.now();
  }

  /** Returns true if it yielded. */
  async tick(): Promise<boolean> {
    if (this.now() - this.sliceStart < this.budgetMs) return false;
    await this.yielder();
    this.yields++;
    this.sliceStart = this.now();
    return true;
  }
}
