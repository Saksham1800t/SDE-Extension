// Accessible name for interactive elements only, redacted and capped at 40 chars (PLAN §11.2).
import { isSensitiveField, redactAccessibleName } from './redactor';

const INTERACTIVE_TAGS = new Set(['a', 'button', 'input', 'select', 'textarea', 'summary']);
const INTERACTIVE_ROLES = new Set(['button', 'link', 'textbox', 'checkbox', 'radio', 'combobox', 'listbox', 'menuitem', 'tab', 'switch', 'slider', 'spinbutton', 'searchbox', 'option']);
const BUTTONISH_INPUT = new Set(['button', 'submit', 'reset']);

export function isInteractive(el: Element, role: string | null): boolean {
  if (INTERACTIVE_TAGS.has(el.localName)) return el.localName !== 'a' || el.hasAttribute('href');
  if (role && INTERACTIVE_ROLES.has(role)) return true;
  const tab = el.getAttribute('tabindex');
  return tab !== null && Number.parseInt(tab, 10) >= 0;
}

function rawName(el: Element): string {
  const label = el.getAttribute('aria-label');
  if (label?.trim()) return label;
  const by = el.getAttribute('aria-labelledby');
  if (by) {
    const root = el.getRootNode() as Document | ShadowRoot;
    const text = by.split(/\s+/).map((id) => root.getElementById?.(id)?.textContent ?? '').join(' ');
    if (text.trim()) return text;
  }
  if (el.localName === 'input') {
    const input = el as HTMLInputElement;
    if (BUTTONISH_INPUT.has(input.type)) return input.value; // a button's value is its label, not user data
    const labels = input.labels ? [...input.labels].map((l) => l.textContent ?? '').join(' ') : '';
    return labels || el.getAttribute('placeholder') || input.title;
  }
  const alt = el.getAttribute('alt');
  if (alt) return alt;
  return (el.textContent ?? '').slice(0, 400) || el.getAttribute('title') || '';
}

export function accessibleNameOf(el: Element, role: string | null): string | undefined {
  if (!isInteractive(el, role)) return undefined;
  const sensitive = isSensitiveField({
    tagName: el.localName,
    type: el.getAttribute('type'),
    autocomplete: el.getAttribute('autocomplete'),
    sensitiveAttr: el.closest('[data-sensitive]') !== null,
  });
  return redactAccessibleName(rawName(el), sensitive);
}
