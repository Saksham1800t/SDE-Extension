import { describe, expect, it } from 'vitest';
import { clusterComponents } from '../../src/analyzers/component-cluster';
import { collectPromptElements, PROMPT_STYLE_KEYS } from '../../src/analyzers/prompt-elements';
import { createReviewStore } from '../../src/devtools/panel/stores/review-store';
import { buildPrompt, estimateTokens, PROMPT_HEADER, type PromptInput } from '../../src/devtools/panel/utils/prompt-builder';
import { findSecrets, redactText } from '../../src/content/redactor';
import type { PromptElement } from '../../src/types/analysis';
import type { AuditIssue } from '../../src/types/audit';
import { DEFAULT_RULE_CONFIG as cfg } from '../../src/types/config';
import { el, many, type ElOpts } from './factory';

let n = 0;
function issue(o: Partial<AuditIssue> = {}): AuditIssue {
  return {
    dedupeKey: `k${++n}`, ruleId: 'layout/horizontal-overflow', source: 'native', category: 'layout-responsive', severity: 'warning', confidence: 'definite',
    outcome: 'fail', title: 'Page scrolls horizontally', explanation: 'Long explanation that must never be in the prompt.', evidence: { scrollWidth: '1400', clientWidth: '1000' },
    occurrenceCount: 1, elementIds: ['a'], selectors: ['main > div#culprit'], currentValue: '1400px wide', expectedValue: '<= 1000px', fix: 'Use max-width: 100%.', ...o,
  };
}
const element = (o: Partial<PromptElement> = {}): PromptElement => ({
  selector: 'main > div#culprit', tagName: 'div', role: null, size: { width: 1400, height: 60 },
  styles: { position: 'static', display: 'block', color: 'rgb(0, 0, 0)', fontSize: '16px' }, ...o,
});
const input = (elements: Record<string, PromptElement> = { a: element() }, clusters: PromptInput['report']['clusters'] = []): PromptInput => ({
  report: { viewport: { label: 'tablet', width: 900, height: 600, emulated: false }, clusters },
  elements,
});

describe('prompt content', () => {
  it('has the instructions header, the viewport, and one numbered item per issue', () => {
    const p = buildPrompt(input(), [issue()]);
    expect(p.text.startsWith(PROMPT_HEADER({ label: 'tablet', width: 900, height: 600, emulated: false }))).toBe(true);
    expect(p.text).toContain('Viewport: 900px wide (tablet)');
    expect(p.text).toContain('## Items (1)');
    expect(p.text).toContain('### 1. Page scrolls horizontally');
    expect(p.itemCount).toBe(1);
  });

  it('carries the rule, evidence, expected value, selector, styles and fix', () => {
    const { text } = buildPrompt(input(), [issue()]);
    expect(text).toContain('- Rule: layout/horizontal-overflow (warning, definite)');
    expect(text).toContain('- Found: 1400px wide   Expected: <= 1000px');
    expect(text).toContain('scrollWidth=1400; clientWidth=1000');
    expect(text).toContain('`main > div#culprit` <div> 1400x60');
    expect(text).toContain('styles: position=static; display=block; color=rgb(0, 0, 0); fontSize=16px');
    expect(text).toContain('- Fix: Use max-width: 100%.');
  });

  it('never includes the explanation, the page URL or any page text', () => {
    const report = { viewport: { label: 'desktop' as const, width: 1440, height: 900, emulated: false }, clusters: [], url: 'https://app.example.com/admin/users/42' };
    const { text } = buildPrompt({ report, elements: { a: element() } }, [issue()]);
    expect(text).not.toContain('Long explanation');
    expect(text).not.toContain('example.com');
    expect(text).not.toContain('/admin/users/42');
  });

  it('includes the source hint when the element has one (dev origins only), and not otherwise', () => {
    expect(buildPrompt(input({ a: element({ sourceHint: 'src/App.tsx:12:4' }) }), [issue()]).text).toContain('[src/App.tsx:12:4]');
    expect(buildPrompt(input(), [issue()]).text).not.toMatch(/\.tsx|\.vue|\[src/);
  });

  it('includes the redacted accessible name only for rules that need to find a control by its name', () => {
    const named = { a: element({ accessibleName: 'Copy key [redacted:api-key]' }) };
    expect(buildPrompt(input(named), [issue({ ruleId: 'axe/button-name' })]).text).toContain('name "Copy key [redacted:api-key]"');
    expect(buildPrompt(input(named), [issue({ ruleId: 'layout/horizontal-overflow' })]).text).not.toContain('Copy key');
  });

  it('falls back to the bare selector when an element is unknown', () => {
    const { text } = buildPrompt(input({}), [issue()]);
    expect(text).toContain('`main > div#culprit`');
    expect(text).not.toContain('styles:');
  });

  it('lists only the first few elements and says how many more there are', () => {
    const ids = ['a', 'b', 'c', 'd', 'e'];
    const i = issue({ elementIds: ids, selectors: ids.map((x) => `#${x}`), occurrenceCount: 12 });
    const text = buildPrompt(input(Object.fromEntries(ids.map((x) => [x, element({ selector: `#${x}` })]))), [i]).text;
    expect(text).toContain('Affected (12):');
    expect(text).toContain('`#c`');
    expect(text).not.toContain('`#d`');
    expect(text).toContain('... and 9 more like it');
  });
});

describe('selection and ordering', () => {
  it('orders by severity, then by how many elements are affected', () => {
    const text = buildPrompt(input(), [
      issue({ title: 'Minor one', severity: 'info' }),
      issue({ title: 'Big warning', severity: 'warning', occurrenceCount: 9 }),
      issue({ title: 'Small warning', severity: 'warning', occurrenceCount: 2 }),
      issue({ title: 'Critical one', severity: 'critical', criticalDomain: 'layout' }),
    ]).text;
    const order = ['Critical one', 'Big warning', 'Small warning', 'Minor one'].map((t) => text.indexOf(t));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(text).toContain('(critical, layout, definite)');
  });

  it('leaves out needs-review findings: undecided checks are never turned into fix instructions', () => {
    const p = buildPrompt(input(), [issue({ title: 'Undecided', outcome: 'needs-review' }), issue({ title: 'Decided' })]);
    expect(p.text).not.toContain('Undecided');
    expect(p.itemCount).toBe(1);
  });

  it('is empty (no items) when nothing is selected', () => {
    expect(buildPrompt(input(), []).itemCount).toBe(0);
  });

  it('is deterministic', () => {
    const issues = [issue({ dedupeKey: 'x' }), issue({ dedupeKey: 'y', title: 'Other' })];
    expect(buildPrompt(input(), issues)).toEqual(buildPrompt(input(), issues));
  });
});

describe('token budget (about 350 per issue)', () => {
  const heavy = () => {
    const ids = ['a', 'b', 'c'];
    return issue({
      elementIds: ids, selectors: ids.map((x) => `html > body > main > section.very-long-component-name > div.another-long-wrapper-class > ul.list > li:nth-of-type(${x === 'a' ? 3 : 4}) > a.link-${x}`),
      occurrenceCount: 40, fix: 'A long fix sentence. '.repeat(30),
      evidence: Object.fromEntries(Array.from({ length: 10 }, (_, k) => [`key${k}`, 'value'.repeat(8)])),
    });
  };
  const bigStyles = Object.fromEntries(PROMPT_STYLE_KEYS.map((k) => [k, 'x'.repeat(40)]));

  it('keeps every issue block under the budget by dropping detail, not the point', () => {
    const els = Object.fromEntries(['a', 'b', 'c'].map((x) => [x, element({ selector: `#${x}`, styles: bigStyles })]));
    const p = buildPrompt(input(els), [heavy()]);
    const block = p.text.slice(p.text.indexOf('### 1.'));
    expect(estimateTokens(block)).toBeLessThanOrEqual(cfg.promptTokensPerIssue);
    expect(block).toContain('- Rule: layout/horizontal-overflow');
    expect(block).toContain('- Fix:');
  });

  it('a small issue keeps its full detail', () => {
    const p = buildPrompt(input(), [issue()]);
    expect(estimateTokens(p.text.slice(p.text.indexOf('### 1.')))).toBeLessThan(cfg.promptTokensPerIssue);
    expect(p.text).toContain('styles:');
  });

  it('estimates tokens at about four characters each', () => {
    expect(estimateTokens('x'.repeat(400))).toBe(100);
    expect(estimateTokens('')).toBe(0);
  });
});

describe('component groups are batched into one item', () => {
  const BLUE = 'rgb(37, 99, 235)';
  const btn = (o: ElOpts = {}) => el({ tag: 'button', role: 'button', height: 36, width: 90, textLength: 4, ...o, styles: { borderRadius: '6px', padding: '8px 16px', fontSize: '14px', fontWeight: '500', backgroundColor: BLUE, ...o.styles } });
  const odd1 = btn({ styles: { borderRadius: '0px' }, selector: '#odd1' });
  const odd2 = btn({ styles: { borderRadius: '0px', padding: '2px 4px' }, selector: '#odd2' });
  const analysis = clusterComponents([...many(7, () => btn()), odd1, odd2], cfg);

  it('turns all outliers of a group into a single "apply this spec" item', () => {
    const p = buildPrompt(input({}, analysis.clusters), analysis.issues);
    expect(analysis.issues.length).toBeGreaterThan(1); // one issue per property...
    expect(p.itemCount).toBe(1); // ...but one prompt item per group
    expect(p.text).toContain('2 outlying buttons do not match their group');
    expect(p.text).toContain('Group: 9 buttons, md size');
    expect(p.text).toContain('border-radius: 6px');
    expect(p.text).toContain('`#odd1`: border-radius 0px -> 6px');
    expect(p.text).toContain('`#odd2`: border-radius 0px -> 6px; padding 2px 4px -> 8px 16px');
  });

  it('only mentions the properties that were selected', () => {
    const onlyRadius = analysis.issues.filter((i) => i.ruleId === 'component/outlier-border-radius');
    const p = buildPrompt(input({}, analysis.clusters), onlyRadius);
    expect(p.text).toContain('border-radius 0px -> 6px');
    expect(p.text).not.toContain('padding 2px 4px');
  });

  it('keeps the source hint of an outlier', () => {
    const hinted = { ...odd1, sourceHint: 'src/Button.tsx:9:3' };
    const a = clusterComponents([...many(7, () => btn()), hinted, odd2], cfg);
    expect(buildPrompt(input({}, a.clusters), a.issues).text).toContain('[src/Button.tsx:9:3]');
  });

  it('caps the listed outliers and counts the rest', () => {
    const many20 = clusterComponents([...many(20, () => btn()), ...many(12, () => btn({ styles: { borderRadius: '0px' } }))], cfg);
    const text = buildPrompt(input({}, many20.clusters), many20.issues).text;
    expect(text).toContain('12 outlying buttons');
    expect(text).toContain(`... and ${12 - cfg.promptClusterOutliers} more`);
  });
});

describe('redaction of the finished draft', () => {
  const KEY = 'sk-' + 'ant-api03-AbCdEfGhIjKlMnOpQrStUv';

  it('masks a secret that slipped into a selector or title, and reports it', () => {
    const p = buildPrompt(input(), [issue({ title: `Leak ${KEY}`, selectors: ['a[data-x="jane@example.com"]'] })]);
    expect(p.text).not.toContain(KEY);
    expect(p.text).not.toContain('jane@example.com');
    expect(p.text).toContain('[redacted:api-key]');
    expect(p.redactions).toEqual(expect.arrayContaining([{ kind: 'api-key', count: 1 }, { kind: 'email', count: 1 }]));
  });

  it('reports nothing when nothing was masked, and leaves the text as built', () => {
    const p = buildPrompt(input(), [issue()]);
    expect(p.redactions).toEqual([]);
    expect(p.text).toBe(redactText(p.text));
  });
});

describe('findSecrets', () => {
  it('counts each kind', () => {
    const text = 'a@b.co c@d.io Bearer abcdef1234567890xyz and +1 (415) 555-0132';
    expect(Object.fromEntries(findSecrets(text).map((s) => [s.kind, s.count]))).toEqual({ bearer: 1, email: 2, phone: 1 });
  });
  it('finds nothing in plain prose or already-masked text', () => {
    expect(findSecrets('Set border-radius to 8px; width 1400px; 2026-12-05')).toEqual([]);
    expect(findSecrets('[redacted:email] and [redacted:api-key]')).toEqual([]);
  });
});

describe('collectPromptElements', () => {
  it('keeps only referenced elements, a few per issue, with just the prompt style keys', () => {
    const els = ['a', 'b', 'c', 'd', 'e'].map((id) => el({ id, selector: `#${id}`, styles: { color: 'rgb(1, 2, 3)' } }));
    const out = collectPromptElements([issue({ elementIds: ['a', 'b', 'c', 'd'], selectors: ['#a', '#b', '#c', '#d'] })], [], els, cfg);
    expect(Object.keys(out).sort()).toEqual(['a', 'b', 'c']); // promptElementsPerIssue = 3; 'd' and 'e' are left out
    expect(Object.keys(out.a!.styles).sort()).toEqual([...PROMPT_STYLE_KEYS, 'position'].sort());
    expect(out.a).toMatchObject({ selector: '#a', tagName: 'div', size: { width: 100, height: 20 } });
  });
  it('includes cluster outliers and never any page text field', () => {
    const odd = { ...el({ id: 'o', selector: '#o' }), accessibleName: 'Save [redacted:email]' };
    const out = collectPromptElements([], [{ clusterId: 'c', componentType: 'button', detectionConfidence: 'definite', sizeBucket: 'md', consistencyScore: 90, totalInstances: 5, recommendedSpec: {}, outliers: [{ elementId: 'o', selector: '#o', diffs: {} }] }], [odd], cfg);
    expect(out.o!.accessibleName).toBe('Save [redacted:email]'); // already redacted at the scanner
    expect(JSON.stringify(out)).not.toMatch(/textLength|textContent/);
  });
});

describe('review store', () => {
  const draft = { text: 'x', itemCount: 1, estimatedTokens: 1, redactions: [] };
  it('opens a draft for review and closes it, notifying subscribers', () => {
    const store = createReviewStore();
    let calls = 0;
    store.subscribe(() => calls++);
    store.open(draft);
    expect(store.getState().draft).toBe(draft);
    store.close();
    expect(store.getState().draft).toBeNull();
    expect(calls).toBe(2);
  });
  it('does not open an empty prompt', () => {
    const store = createReviewStore();
    store.open({ ...draft, itemCount: 0 });
    expect(store.getState().draft).toBeNull();
  });
});
