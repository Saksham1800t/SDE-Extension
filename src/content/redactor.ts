// Best-effort secret/PII masking (PLAN §11.2). Pure: no DOM. Redaction is NOT a guarantee, which is
// why every outbound payload also goes through the mandatory review modal (RULES.md rule 4).

export const NAME_MAX_CHARS = 40;

type Replace = (kind: string) => string;

interface Pattern {
  kind: string;
  re: RegExp;
}

const SECRET_PATTERNS: readonly Pattern[] = [
  { kind: 'jwt', re: /\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}/g },
  { kind: 'bearer', re: /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi },
  { kind: 'api-key', re: /\bsk-[A-Za-z0-9_-]{16,}/g },
  { kind: 'api-key', re: /\bAIza[0-9A-Za-z_-]{20,}/g },
  { kind: 'api-key', re: /\bgh[pousr]_[A-Za-z0-9]{20,}/g },
  { kind: 'api-key', re: /\bxox[abprs]-[A-Za-z0-9-]{10,}/g },
  { kind: 'api-key', re: /\bAKIA[0-9A-Z]{16}\b/g },
  { kind: 'uuid', re: /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi },
  { kind: 'hex', re: /\b[0-9a-f]{32,}\b/gi },
  { kind: 'email', re: /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g },
];

function luhn(digits: string): boolean {
  let sum = 0;
  let alt = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let n = digits.charCodeAt(i) - 48;
    if (alt) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    alt = !alt;
  }
  return sum % 10 === 0;
}

function maskDigitRuns(input: string, replace: Replace): string {
  return input.replace(/\+?\d[\d\s().-]{8,}\d/g, (m) => {
    const digits = m.replace(/\D/g, '');
    if (digits.length >= 13 && digits.length <= 19 && luhn(digits)) return replace('card');
    if (digits.length >= 10 && digits.length <= 15) return replace('phone');
    return m;
  });
}

/**
 * Cheap pre-check: every secret pattern below needs one of these tokens (a long hex run, an '@', a key prefix, or ten
 * digits). Strings without any of them (almost every selector segment) skip the full regex pass. A unit test compares
 * this shortcut against the full pass on many strings so the two can never disagree.
 */
const SECRET_HINT = /[0-9a-f]{12}|@|eyJ|Bearer|sk-|AIza|gh[pousr]_|xox[abprs]-|AKIA|(?:\D*\d){10}/i;

export function mightContainSecret(input: string): boolean {
  return SECRET_HINT.test(input);
}

/** Every pattern, on every string. The reference the shortcut is tested against. */
function redactExhaustive(input: string, replace: Replace): string {
  let out = input;
  for (const { kind, re } of SECRET_PATTERNS) out = out.replace(re, () => replace(kind));
  return maskDigitRuns(out, replace);
}

function redactWith(input: string, replace: Replace): string {
  return mightContainSecret(input) ? redactExhaustive(input, replace) : input;
}

/** Reference implementation without the shortcut, for tests only. */
export function redactTextExhaustive(input: string): string {
  return redactExhaustive(input, (kind) => `[redacted:${kind}]`);
}

/** Which kinds of secret are still present in `input`, and how many of each (used by the review modal). */
export function findSecrets(input: string): Array<{ kind: string; count: number }> {
  const counts = new Map<string, number>();
  redactWith(input, (kind) => {
    counts.set(kind, (counts.get(kind) ?? 0) + 1);
    return '';
  });
  return [...counts].map(([kind, count]) => ({ kind, count }));
}

/** Mask secrets, emails, phone and card numbers in free text. Not truncated. */
export function redactText(input: string): string {
  return redactWith(input, (kind) => `[redacted:${kind}]`);
}

/**
 * Mask the same things inside a CSS selector, plus UUIDs and long hex runs. The replacement is a
 * plain identifier so the selector stays syntactically valid.
 */
export function redactSelector(selector: string): string {
  const masked = redactWith(selector, () => 'REDACTED');
  return masked.replace(/[0-9a-f]{12,}/gi, 'REDACTED');
}

/** Strip query string, fragment and credentials from a URL. Unparseable input yields ''. */
export function redactUrl(url: string): string {
  try {
    const u = new URL(url);
    u.search = '';
    u.hash = '';
    u.username = '';
    u.password = '';
    return u.toString();
  } catch {
    return '';
  }
}

export interface FieldInfo {
  tagName: string;
  type?: string | null;
  autocomplete?: string | null;
  sensitiveAttr?: boolean; // [data-sensitive] on the element or an ancestor
}

/** Fields whose value (and name) must never be collected. */
export function isSensitiveField(f: FieldInfo): boolean {
  if (f.sensitiveAttr) return true;
  const type = (f.type ?? '').toLowerCase();
  if (type === 'password' || type === 'hidden') return true;
  const ac = (f.autocomplete ?? '').toLowerCase();
  return /(^|\s)(cc-|current-password|new-password|one-time-code)/.test(ac);
}

/** Redact first, then truncate, so a secret cut in half is never partially exposed. */
export function redactAccessibleName(raw: string, sensitive: boolean): string | undefined {
  if (sensitive) return undefined;
  const collapsed = raw.replace(/\s+/g, ' ').trim();
  if (!collapsed) return undefined;
  const redacted = redactText(collapsed);
  return redacted.length > NAME_MAX_CHARS ? `${redacted.slice(0, NAME_MAX_CHARS - 1)}…` : redacted;
}
