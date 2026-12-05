// Stable-preferring selectors (PLAN §9.2). Redaction (step 7) is applied on top of these.
import { escapeAttrValue, isStableToken } from './scan-utils';

const TESTID_ATTRS = ['data-testid', 'data-test'] as const;
const MAX_CLASSES = 2;

/** Builds selectors incrementally; segments and paths are cached so a full scan stays O(n). */
export class SelectorBuilder {
  /** @param redact applied to every segment once, so cached paths are already redacted */
  constructor(private readonly redact: (segment: string) => string = (s) => s) {}

  private readonly paths = new WeakMap<Element, string>();
  private readonly nth = new WeakMap<Element, number>(); // 1-based index among same-tag siblings; 0 = only one

  selectorFor(el: Element): string {
    const cached = this.paths.get(el);
    if (cached) return cached;
    const anchored = this.anchoredSegment(el);
    let path: string;
    if (anchored) {
      path = this.redact(anchored);
    } else {
      const parent = el.parentElement; // null at a shadow-root / document boundary
      const seg = this.redact(this.segment(el));
      path = parent ? `${this.selectorFor(parent)} > ${seg}` : seg;
    }
    this.paths.set(el, path);
    return path;
  }

  /** A stable test id or id is trusted as a root for the selector. */
  private anchoredSegment(el: Element): string | null {
    const tag = el.localName;
    for (const attr of TESTID_ATTRS) {
      const v = el.getAttribute(attr);
      if (v && isStableToken(v)) return `${tag}[${attr}="${escapeAttrValue(v)}"]`;
    }
    const id = el.id;
    if (id && isStableToken(id)) return `${tag}#${CSS.escape(id)}`;
    return null;
  }

  private segment(el: Element): string {
    let seg = el.localName;
    let used = 0;
    for (const cls of el.classList) {
      if (used >= MAX_CLASSES) break;
      if (isStableToken(cls)) {
        seg += `.${CSS.escape(cls)}`;
        used++;
      }
    }
    const n = this.nthOfType(el);
    return n > 0 ? `${seg}:nth-of-type(${n})` : seg;
  }

  private nthOfType(el: Element): number {
    const known = this.nth.get(el);
    if (known !== undefined) return known;
    const parent = el.parentElement;
    if (!parent) {
      this.nth.set(el, 0);
      return 0;
    }
    // One pass over the siblings fills the cache for all of them.
    const counts = new Map<string, number>();
    for (const sib of parent.children) counts.set(sib.localName, (counts.get(sib.localName) ?? 0) + 1);
    const seen = new Map<string, number>();
    for (const sib of parent.children) {
      const i = (seen.get(sib.localName) ?? 0) + 1;
      seen.set(sib.localName, i);
      this.nth.set(sib, (counts.get(sib.localName) ?? 1) > 1 ? i : 0);
    }
    return this.nth.get(el) ?? 0;
  }
}
