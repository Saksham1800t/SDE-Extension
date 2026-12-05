// Splits a tree into chunks of bounded size so axe-core can run piece by piece with yields in between
// (PLAN §5.2). Pure: works on any tree shape, so it is unit-tested without a DOM.

export interface ChunkPlan<T> {
  /** Groups of subtree roots; each group holds at most `maxSize` nodes in total. */
  chunks: T[][];
  /** Total node count of each chunk, parallel to `chunks`. */
  chunkSizes: number[];
  /** Nodes whose subtrees were too big for one chunk; only their children are in `chunks`. */
  containers: T[];
}

function measure<T>(root: T, childrenOf: (n: T) => readonly T[]): Map<T, number> {
  const size = new Map<T, number>();
  // Iterative post-order so a deep tree cannot overflow the call stack.
  const stack: Array<{ node: T; done: boolean }> = [{ node: root, done: false }];
  while (stack.length > 0) {
    const top = stack.pop()!;
    if (top.done) {
      size.set(top.node, 1 + childrenOf(top.node).reduce((s, c) => s + (size.get(c) ?? 0), 0));
    } else {
      stack.push({ node: top.node, done: true });
      for (const c of childrenOf(top.node)) stack.push({ node: c, done: false });
    }
  }
  return size;
}

/** Units are subtrees that fit in one chunk; containers are the oversized nodes above them, in document order. */
function split<T>(root: T, childrenOf: (n: T) => readonly T[], maxSize: number, size: Map<T, number>): { units: T[]; containers: T[] } {
  const units: T[] = [];
  const containers: T[] = [];
  const visit = (n: T): void => {
    if ((size.get(n) ?? 0) <= maxSize) {
      units.push(n);
      return;
    }
    containers.push(n);
    for (const c of childrenOf(n)) visit(c);
  };
  // visit() recurses only through oversized nodes, which are rare, so depth stays small.
  visit(root);
  return { units, containers };
}

function pack<T>(units: readonly T[], size: Map<T, number>, maxSize: number): { chunks: T[][]; chunkSizes: number[] } {
  const chunks: T[][] = [];
  const chunkSizes: number[] = [];
  let current: T[] = [];
  let total = 0;
  for (const u of units) {
    const s = size.get(u) ?? 1;
    if (current.length > 0 && total + s > maxSize) {
      chunks.push(current);
      chunkSizes.push(total);
      current = [];
      total = 0;
    }
    current.push(u);
    total += s;
  }
  if (current.length > 0) {
    chunks.push(current);
    chunkSizes.push(total);
  }
  return { chunks, chunkSizes };
}

export function planChunks<T>(root: T, childrenOf: (n: T) => readonly T[], maxSize: number): ChunkPlan<T> {
  const size = measure(root, childrenOf);
  const { units, containers } = split(root, childrenOf, maxSize, size);
  return { ...pack(units, size, maxSize), containers };
}

/**
 * The same plan, divided in two: the units and containers `isPriority` accepts (the ones on screen) and all the others. Together they
 * hold exactly the nodes `planChunks` would, each once, so running the priority plan first and the rest later checks everything.
 * `isPriority` is asked once per unit root and once per container, never per node.
 */
export function planPhasedChunks<T>(
  root: T,
  childrenOf: (n: T) => readonly T[],
  maxSize: number,
  isPriority: (n: T) => boolean,
): { priority: ChunkPlan<T>; rest: ChunkPlan<T> } {
  const size = measure(root, childrenOf);
  const { units, containers } = split(root, childrenOf, maxSize, size);
  const priorityUnits: T[] = [];
  const restUnits: T[] = [];
  for (const u of units) (isPriority(u) ? priorityUnits : restUnits).push(u);
  const priorityContainers: T[] = [];
  const restContainers: T[] = [];
  for (const c of containers) (isPriority(c) ? priorityContainers : restContainers).push(c);
  return {
    priority: { ...pack(priorityUnits, size, maxSize), containers: priorityContainers },
    rest: { ...pack(restUnits, size, maxSize), containers: restContainers },
  };
}
