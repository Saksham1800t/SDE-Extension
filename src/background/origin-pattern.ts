// Pure helpers: turn a page origin into a Chrome match pattern (PLAN §7.2).
// Host permissions ignore ports, so the pattern is scheme + host only.

export function originToPattern(origin: string): string | null {
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  return `${url.protocol}//${url.hostname}/*`;
}

/** Stable, id-safe key for registerContentScripts. */
export function scriptIdForPattern(pattern: string): string {
  return `uilint-${pattern.replace(/[^a-zA-Z0-9]+/g, '_')}`;
}
