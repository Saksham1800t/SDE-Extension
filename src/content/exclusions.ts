// What the scanner must not look at (PLAN §9.1). Selectors are plain data; matching is injected.
import type { Exclusions } from '../types/config';

export const IGNORE_ATTRIBUTE = 'data-uilint-ignore';

/** Third-party widgets that are not part of the audited product. */
export const BUILT_IN_EXCLUSION_SELECTORS: readonly string[] = [
  // Chat widgets
  '#intercom-container', '.intercom-lightweight-app', '.intercom-app', 'iframe[name="intercom-notifications-frame"]',
  '#drift-widget-container', '#drift-frame-controller',
  '#hubspot-messages-iframe-container',
  '.crisp-client',
  'iframe#launcher', 'iframe#webWidget',
  '#tidio-chat', '#tidio-chat-iframe',
  '#chat-widget-container',
  // Cookie-consent frameworks
  '#onetrust-consent-sdk', '#onetrust-banner-sdk',
  '#CybotCookiebotDialog', '#CybotCookiebotDialogBodyUnderlay',
  '.cc-window', '.osano-cm-window', '.cky-consent-container',
  '#usercentrics-root', '#didomi-host', '.fc-consent-root', '#qc-cmp2-container', '#truste-consent-track',
  // Ads
  'ins.adsbygoogle', 'iframe[id^="google_ads_iframe"]', 'div[id^="google_ads_iframe"]', 'iframe[id^="aswift_"]',
  'iframe[src*="doubleclick.net"]', 'iframe[src*="googlesyndication.com"]',
];

export interface CompiledExclusions {
  selector: string; // '' when there is nothing to match
  invalid: string[];
}

/** Combine user + built-in selectors into one; invalid user selectors are dropped and reported. */
export function compileExclusions(cfg: Exclusions, isValidSelector: (s: string) => boolean): CompiledExclusions {
  const invalid: string[] = [];
  const parts: string[] = [`[${IGNORE_ATTRIBUTE}]`];
  if (cfg.builtInSignatures) parts.push(...BUILT_IN_EXCLUSION_SELECTORS);
  for (const raw of cfg.selectors) {
    const s = raw.trim();
    if (!s) continue;
    if (isValidSelector(s)) parts.push(s);
    else invalid.push(s);
  }
  return { selector: parts.join(', '), invalid };
}

/**
 * The overlay host is excluded by identity, never by attribute or tag name, so a page cannot
 * spoof it. The overlay (step 13) registers its element here.
 */
const overlayHosts = new WeakSet<object>();
export function registerOverlayHost(el: object): void {
  overlayHosts.add(el);
}

export interface Matchable {
  matches(selector: string): boolean;
}

export interface Queryable {
  querySelectorAll(selector: string): ArrayLike<object>;
}

export interface ExclusionMatcher {
  isExcluded: (el: Matchable) => boolean;
  /**
   * The same answer as `isExcluded`, computed once per root: one `querySelectorAll` instead of one `matches` per element
   * (about 2 µs each against ~35 selectors, which is measurable at 10k nodes). The set is taken when the root starts being
   * scanned; the overlay host is still checked by identity on every call.
   */
  prepare: (root: Queryable) => (el: Matchable) => boolean;
  invalidSelectors: string[];
}

export function createMatcher(compiled: CompiledExclusions): ExclusionMatcher {
  const { selector, invalid } = compiled;
  return {
    invalidSelectors: invalid,
    isExcluded: (el) => overlayHosts.has(el) || (selector !== '' && el.matches(selector)),
    prepare: (root) => {
      const matched = selector === '' ? null : new Set<object>(Array.from(root.querySelectorAll(selector)));
      return (el) => overlayHosts.has(el) || (matched !== null && matched.has(el));
    },
  };
}

export const DEFAULT_EXCLUSIONS: Exclusions = { selectors: [], builtInSignatures: true };

export function isExclusionsConfig(v: unknown): v is Exclusions {
  return (
    typeof v === 'object' &&
    v !== null &&
    Array.isArray((v as Exclusions).selectors) &&
    (v as Exclusions).selectors.every((s) => typeof s === 'string') &&
    typeof (v as Exclusions).builtInSignatures === 'boolean'
  );
}

/** DOM glue: checks selector syntax with the browser's own parser. */
export function domSelectorValidator(doc: Document): (s: string) => boolean {
  return (s) => {
    try {
      doc.createDocumentFragment().querySelector(s);
      return true;
    } catch {
      return false;
    }
  };
}
