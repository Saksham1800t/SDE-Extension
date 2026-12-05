// Pure helpers for the scanner (no DOM access), so they can be unit-tested in Node.
import type { PseudoSnapshot } from '../types/snapshot';

/** FNV-1a 32-bit, hex. */
export function fnv1a(input: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

/** Hash of tag + role + child shape; used for re-location and grouping (PLAN §6.1). */
export function structuralSignature(tag: string, role: string | null, childTags: readonly string[]): string {
  const shape = `${childTags.length}:${childTags.slice(0, 8).join(',')}`;
  return fnv1a(`${tag}|${role ?? ''}|${shape}`);
}

const INPUT_ROLES: Record<string, string | null> = {
  button: 'button', submit: 'button', reset: 'button', image: 'button',
  checkbox: 'checkbox', radio: 'radio', range: 'slider', number: 'spinbutton',
  hidden: null,
};

const TAG_ROLES: Record<string, string> = {
  button: 'button', select: 'combobox', textarea: 'textbox', img: 'img',
  h1: 'heading', h2: 'heading', h3: 'heading', h4: 'heading', h5: 'heading', h6: 'heading',
  nav: 'navigation', main: 'main', aside: 'complementary', article: 'article',
  ul: 'list', ol: 'list', li: 'listitem', table: 'table', form: 'form', dialog: 'dialog',
};

/**
 * Cheap role guess: explicit role attribute, else the implicit role of common tags.
 * Step 12 replaces this with axe's computed role.
 */
export function guessRole(tag: string, attrs: { role?: string | null; type?: string | null; hasHref?: boolean }): string | null {
  const explicit = attrs.role?.trim().split(/\s+/)[0]?.toLowerCase();
  if (explicit) return explicit;
  const t = tag.toLowerCase();
  if (t === 'a') return attrs.hasHref ? 'link' : null;
  if (t === 'input') {
    const type = (attrs.type ?? 'text').toLowerCase();
    return type in INPUT_ROLES ? (INPUT_ROLES[type] ?? null) : 'textbox';
  }
  return TAG_ROLES[t] ?? null;
}

/** 'text' = renders readable characters; 'decorative' = icon-font glyphs, images, gradients. */
export function classifyPseudoContent(content: string): PseudoSnapshot['contentKind'] {
  const c = content.trim();
  if (c === '' || c === 'none' || c === 'normal') return 'none';
  if (/^(url|image-set|-webkit-image-set|linear-gradient|radial-gradient|conic-gradient)\(/i.test(c)) return 'decorative';
  if (/\b(attr|counter|counters)\(/.test(c)) return 'text';
  const m = /^(["'])([\s\S]*)\1$/.exec(c);
  if (!m) return 'text';
  const inner = (m[2] ?? '').replace(/\\([0-9a-fA-F]{1,6})\s?/g, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)));
  if (inner === '') return 'empty';
  // Private Use Area glyphs are icon fonts (Font Awesome, Material Icons, ...).
  if ([...inner].every((ch) => /[\uE000-\uF8FF\u{F0000}-\u{10FFFF}]/u.test(ch) || /\s/.test(ch))) return 'decorative';
  return 'text';
}

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

/** Is an id / class / test-id value stable enough to put in a selector? (PLAN §9.2) */
export function isStableToken(token: string): boolean {
  if (!token || token.length > 40) return false;
  if (UUID.test(token)) return false;
  if (/^[0-9a-f]{8,}$/i.test(token)) return false; // long hex
  if (/[0-9a-f]{12,}/i.test(token)) return false; // long hex run inside a longer token
  if (/@/.test(token)) return false; // email-like
  if (/\d{5,}/.test(token)) return false;
  if (/[[\]:/\\()%]/.test(token)) return false; // Tailwind arbitrary / variants, React useId
  if (/^(css|sc|jsx|svelte|emotion|styled|chakra)-[a-z0-9]{4,}$/i.test(token)) return false; // CSS-in-JS hashes
  if (/__[A-Za-z0-9_-]{4,}$/.test(token) && /[0-9]/.test(token)) return false; // CSS-module hash suffix
  return true;
}

/**
 * Is a box on screen, give or take `marginPx`? Used to decide what the viewport pass reports first. A box with no area is never
 * "on screen" (it is invisible), so it waits for the rest pass. Pure: the caller supplies the rectangle and the window size.
 */
export function intersectsViewport(rect: { left: number; top: number; right: number; bottom: number; width: number; height: number }, viewport: { width: number; height: number }, marginPx: number): boolean {
  if (!(rect.width > 0 && rect.height > 0)) return false;
  return rect.right > -marginPx && rect.bottom > -marginPx && rect.left < viewport.width + marginPx && rect.top < viewport.height + marginPx;
}

/** Escape a value for use inside a double-quoted attribute selector. */
export function escapeAttrValue(v: string): string {
  return v.replace(/["\\]/g, '\\$&');
}
