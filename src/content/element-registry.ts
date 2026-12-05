// Element identity without touching the host DOM (PLAN §9.2, RULES.md rule 2).

export class ElementRegistry<T extends object = Element> {
  private readonly ids = new WeakMap<T, string>();
  private readonly byId = new Map<string, WeakRef<T>>();
  private counter = 0;

  /** The prefix keeps ids unique across frames (each frame has its own registry). */
  constructor(private readonly prefix: string = Math.random().toString(36).slice(2, 8)) {}

  getId(el: T): string {
    const existing = this.ids.get(el);
    if (existing) return existing;
    const id = `${this.prefix}-${(++this.counter).toString(36)}`;
    this.ids.set(el, id);
    this.byId.set(id, new WeakRef(el));
    return id;
  }

  lookup(id: string): T | null {
    const el = this.byId.get(id)?.deref();
    if (!el) {
      this.byId.delete(id); // collected: drop the stale entry
      return null;
    }
    return el;
  }

  /** Remove entries whose element was garbage collected. */
  prune(): number {
    let removed = 0;
    for (const [id, ref] of this.byId) {
      if (!ref.deref()) {
        this.byId.delete(id);
        removed++;
      }
    }
    return removed;
  }

  get size(): number {
    return this.byId.size;
  }
}

export const registry = new ElementRegistry<Element>();
