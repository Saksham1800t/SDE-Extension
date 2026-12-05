// RULES.md rule 10 / PLAN §10: source hints only on dev origins.

/** localhost, 127.0.0.1, [::1], *.local, plus a user allowlist of hostnames. */
export function isDevHostname(hostname: string, allowlist: readonly string[] = []): boolean {
  const h = hostname.toLowerCase();
  if (h === 'localhost' || h === '127.0.0.1' || h === '[::1]' || h === '::1') return true;
  if (h.endsWith('.local') || h.endsWith('.localhost')) return true;
  return allowlist.some((a) => a.toLowerCase() === h);
}
