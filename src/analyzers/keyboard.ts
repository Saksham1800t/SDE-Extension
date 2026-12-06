// Keyboard reachability from the scan alone (PLAN §8.6, static pass; no permission needed). Pure: FrameSnapshot[] in, AuditIssue[] out.
// (A positive tabindex is not checked here: axe-core's `tabindex` rule already reports it.)
// What can only be seen by pressing keys (focus getting stuck, covered or lost) is the opt-in keyboard walk in the Views tab.
import type { AuditIssue, Confidence } from '../types/audit';
import type { RuleConfig } from '../types/config';
import type { ElementSnapshot, FrameSnapshot } from '../types/snapshot';

export const KEYBOARD_RULES = {
  roleNotFocusable: 'keyboard/role-not-focusable',
  clickableNotFocusable: 'keyboard/clickable-not-focusable',
} as const;

const HELP = 'https://www.w3.org/WAI/WCAG22/Understanding/keyboard.html';

/** Elements the browser puts in the tab order by itself (an <a> is left out: the scan cannot tell whether it has an href once it has a role). */
const NATIVE = new Set(['a', 'button', 'input', 'select', 'textarea', 'summary', 'iframe', 'area', 'label', 'details', 'audio', 'video']);
/** Roles whose elements are expected to be in the tab order on their own. (Items of menus, tabs and listboxes often use a roving tabindex or aria-activedescendant, so they are not judged.) */
const OWN_STOP_ROLES = new Set(['button', 'link', 'checkbox', 'switch']);
/** Roles that make an element something a person acts on. */
const ACTION_ROLES = new Set(['button', 'link', 'checkbox', 'switch', 'radio', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'tab', 'option', 'textbox', 'combobox', 'slider', 'spinbutton', 'searchbox']);
/** Plain containers a click handler is often put on. */
const PLAIN = new Set(['div', 'span', 'li', 'img', 'svg', 'i', 'p']);
const MIN_SIZE = 8;

const isNativeStop = (e: ElementSnapshot) => NATIVE.has(e.tagName);
const isStop = (e: ElementSnapshot) => isNativeStop(e) || (e.styles.tabIndex !== undefined && e.styles.tabIndex >= 0) || (e.role !== null && ACTION_ROLES.has(e.role));

function issue(ruleId: string, confidence: Confidence, title: string, explanation: string, fix: string, elements: readonly ElementSnapshot[], value: string, cfg: RuleConfig): AuditIssue {
  const shown = elements.slice(0, cfg.issueElementCap);
  return {
    dedupeKey: `${ruleId}::page::${value}`, ruleId, source: 'native', category: 'accessibility', severity: 'warning', confidence, outcome: 'fail',
    title, explanation, evidence: { elements: String(elements.length) }, occurrenceCount: elements.length,
    elementIds: shown.map((e) => e.id), selectors: shown.map((e) => e.selector), currentValue: value, fix, helpUrl: HELP,
  };
}

interface FrameFindings {
  roleOnly: ElementSnapshot[];
  clickable: ElementSnapshot[];
  /** What each check had something to look at. */
  saw: { role: boolean; pointer: boolean };
}

function inspect(frame: FrameSnapshot): FrameFindings {
  const out: FrameFindings = { roleOnly: [], clickable: [], saw: { role: false, pointer: false } };
  const byId = new Map(frame.elements.map((e) => [e.id, e]));
  const children = new Map<string, ElementSnapshot[]>();
  for (const e of frame.elements) if (e.parentId) children.set(e.parentId, [...(children.get(e.parentId) ?? []), e]);

  const insideStop = (e: ElementSnapshot): boolean => {
    for (let a = e.parentId ? byId.get(e.parentId) : undefined; a; a = a.parentId ? byId.get(a.parentId) : undefined) if (isStop(a)) return true;
    return false;
  };
  const holdsStop = (e: ElementSnapshot): boolean => (children.get(e.id) ?? []).some((c) => isStop(c) || holdsStop(c));

  for (const e of frame.elements) {
    if (!e.visible) continue;
    const tab = e.styles.tabIndex;

    if (e.role !== null && OWN_STOP_ROLES.has(e.role) && !isNativeStop(e)) {
      out.saw.role = true;
      if (tab === undefined) out.roleOnly.push(e);
      continue;
    }

    if (e.role === null && PLAIN.has(e.tagName) && tab === undefined && e.rectViewport.width >= MIN_SIZE && e.rectViewport.height >= MIN_SIZE) {
      if (e.styles.cursor !== 'pointer') continue;
      const parent = e.parentId ? byId.get(e.parentId) : undefined;
      if (parent && parent.styles.cursor === 'pointer') continue; // the cursor is inherited: the parent is what asked for it
      out.saw.pointer = true;
      if (insideStop(e) || holdsStop(e)) continue; // part of a control, or a card with a real link or button inside it
      out.clickable.push(e);
    }
  }
  return out;
}

export interface KeyboardAnalysis {
  issues: AuditIssue[];
  applicableChecks: number;
}

export function analyzeKeyboard(frames: readonly FrameSnapshot[], cfg: RuleConfig): KeyboardAnalysis {
  const all: FrameFindings = { roleOnly: [], clickable: [], saw: { role: false, pointer: false } };
  for (const f of frames) {
    const r = inspect(f);
    all.roleOnly.push(...r.roleOnly);
    all.clickable.push(...r.clickable);
    all.saw.role ||= r.saw.role;
    all.saw.pointer ||= r.saw.pointer;
  }
  const issues: AuditIssue[] = [];
  if (all.roleOnly.length > 0) {
    issues.push(issue(KEYBOARD_RULES.roleNotFocusable, 'definite', 'A control cannot be reached with the keyboard',
      'An element has the role of a button, link, checkbox or switch but is not a native control and has no tabindex, so Tab skips it. People who do not use a mouse cannot reach it (WCAG 2.1.1).',
      'Use a real <button> or <a href>, which are focusable and respond to Enter and Space. If it has to stay a custom element, add tabindex="0" and key handlers.', all.roleOnly, 'role without tabindex', cfg));
  }
  if (all.clickable.length > 0) {
    issues.push(issue(KEYBOARD_RULES.clickableNotFocusable, 'likely', 'Something that looks clickable cannot be reached with the keyboard',
      'An element shows the pointer cursor, as clickable things do, but has no role and no tabindex, and nothing focusable in or around it. Tab skips it, so a click handler on it is out of reach without a mouse. (A click handler cannot be seen from here: if it does nothing, this can be ignored.)',
      'Make it a <button> or <a href>, or give it a role, tabindex="0" and Enter and Space handlers.', all.clickable, 'pointer without tabindex', cfg));
  }
  return { issues, applicableChecks: [all.saw.role, all.saw.pointer].filter(Boolean).length };
}
