// Merges an incremental rescan into what is already known about a frame (PLAN §9.3). Pure: snapshots and slices in, new ones out.
import { PAGE_LEVEL_RULES, type AxeRuleSlice } from '../types/a11y';
import type { LiveDelta, MovedElement } from '../types/live';
import type { ElementSnapshot } from '../types/snapshot';

export interface MergeResult {
  elements: ElementSnapshot[];
  /** Ids that were in the replaced subtrees or left the page: whatever was said about them before no longer holds. */
  stale: Set<string>;
  /** Ids that are no longer on the page at all. */
  gone: Set<string>;
}

/** Every id at or under one of `roots`, following parent links. */
function subtreeIds(elements: readonly ElementSnapshot[], roots: ReadonlySet<string>): Map<string, string> {
  const byId = new Map(elements.map((e) => [e.id, e]));
  /** id -> the replaced root it is under, or '' for none. */
  const under = new Map<string, string>();
  const find = (id: string): string => {
    const chain: string[] = [];
    let current: string | null = id;
    let found = '';
    while (current !== null) {
      const known = under.get(current);
      if (known !== undefined) {
        found = known;
        break;
      }
      if (roots.has(current)) {
        found = current;
        under.set(current, current);
        break;
      }
      chain.push(current);
      if (chain.length > byId.size) break; // a parent loop cannot happen, and must not hang if it did
      current = byId.get(current)?.parentId ?? null;
    }
    for (const c of chain) under.set(c, found);
    return found;
  };
  const out = new Map<string, string>();
  for (const e of elements) {
    const root = find(e.id);
    if (root) out.set(e.id, root);
  }
  return out;
}

const moveTo = (e: ElementSnapshot, m: MovedElement): ElementSnapshot => ({
  ...e,
  visible: m.visible,
  rectViewport: { x: m.x, y: m.y, width: m.width, height: m.height },
  rectDoc: { x: m.x + m.scrollX, y: m.y + m.scrollY, width: m.width, height: m.height },
});

/** The new element list: replaced subtrees go where the old ones were, so document order (which the analyzers keep) stays. */
export function mergeElements(previous: readonly ElementSnapshot[], delta: LiveDelta): MergeResult {
  const roots = new Set(delta.replaced);
  const gone = new Set(delta.gone);
  const replaced = subtreeIds(previous, roots);
  const incoming = subtreeIds(delta.elements, roots);
  const fresh = new Map(delta.elements.map((e) => [e.id, e]));
  const moved = new Map(delta.moved.map((m) => [m.id, m]));
  const block = new Map<string, ElementSnapshot[]>();
  for (const e of delta.elements) {
    const root = incoming.get(e.id);
    if (root) block.set(root, [...(block.get(root) ?? []), e]);
  }

  const out: ElementSnapshot[] = [];
  const placed = new Set<string>();
  const put = (e: ElementSnapshot) => {
    if (placed.has(e.id)) return;
    placed.add(e.id);
    out.push(e);
  };
  for (const old of previous) {
    const root = replaced.get(old.id);
    if (root) {
      const next = block.get(root);
      if (next) {
        next.forEach(put);
        block.delete(root);
      }
      continue;
    }
    if (gone.has(old.id)) continue;
    const update = fresh.get(old.id);
    if (update) put(update);
    else {
      const m = moved.get(old.id);
      put(m ? moveTo(old, m) : old);
    }
  }
  // What is new to the list (a subtree that was not known before) goes at the end.
  for (const e of delta.elements) put(e);

  const stale = new Set<string>([...replaced.keys(), ...gone]);
  return { elements: out, stale, gone: new Set([...stale].filter((id) => !placed.has(id))) };
}

const PAGE_RULES: ReadonlySet<string> = new Set(PAGE_LEVEL_RULES);

/**
 * The accessibility results after a change. Element rules lose what they said about the replaced elements. Whole-document rules are
 * run again by the page, so their old results are dropped altogether. "This rule applied" markers are kept.
 */
export function mergeAxe(previous: readonly AxeRuleSlice[], next: readonly AxeRuleSlice[] | undefined, stale: ReadonlySet<string>, gone: ReadonlySet<string>): AxeRuleSlice[] {
  const rerun = next !== undefined;
  const kept: AxeRuleSlice[] = [];
  for (const slice of previous) {
    if (slice.kind === 'pass') {
      kept.push(slice);
      continue;
    }
    if (rerun && PAGE_RULES.has(slice.ruleId)) continue;
    // Without a new run, a changed element keeps what was said about it until a full scan; one that left the page does not.
    const drop = rerun ? stale : gone;
    const nodes = slice.nodes.filter((n) => !drop.has(n.elementId));
    if (nodes.length > 0) kept.push(nodes.length === slice.nodes.length ? slice : { ...slice, nodes });
  }
  return next ? [...kept, ...next] : kept;
}
