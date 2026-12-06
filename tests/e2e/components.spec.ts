import { test, expect } from './fixtures';
import { openPanel, openSite, openTab, scanViaUi } from './helpers';

test('component clusters: worst first, outliers with property diffs, variants kept apart', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  const { tabId } = await openSite(context, serviceWorker, `${siteOrigin}/components.html`, { width: 900, height: 700 });
  const panel = await openPanel(context, extensionId, tabId, siteOrigin);
  const issues = await scanViaUi(panel);

  // Issues: exactly the two seeded deviations, nothing for secondary buttons, links or the checkbox
  const component = issues.filter((i) => i.ruleId.startsWith('component/'));
  expect(component.map((i) => i.ruleId).sort()).toEqual(['component/outlier-border-radius', 'component/outlier-padding']);
  expect(component.every((i) => i.confidence === 'likely' && i.severity === 'warning')).toBe(true);
  expect(component.find((i) => i.ruleId.endsWith('border-radius'))!.text).toContain('1 of 9 similar buttons');
  expect(component.find((i) => i.ruleId.endsWith('padding'))!.text).toContain('1 of 6 similar inputs');

  // Report: clusters are listed worst first (the input group, 97.2, is worse than the button group, 98.1)
  await openTab(panel, /^components/i);
  const clusters = panel.getByTestId('cluster');
  const scores = (await clusters.evaluateAll((n) => n.map((x) => Number(x.getAttribute('data-score'))))).slice(0, 2);
  expect(scores[0]!).toBeLessThan(scores[1]!);
  const first = clusters.first();
  await expect(first).toContainText('input');
  await expect(first.getByTestId('outlier')).toContainText('padding: 0px 24px');
  await expect(first.getByTestId('outlier')).toContainText('0px 12px');

  const buttons = panel.locator('[data-testid="cluster"][data-cluster-id^="button:button:md:#2563eb"]');
  await expect(buttons).toContainText('9 instances');
  await expect(buttons.getByTestId('outlier')).toContainText('border-radius: 0px');
  await expect(buttons.getByTestId('outlier')).toContainText('6px');
  await expect(buttons.getByTestId('outlier')).toContainText('#odd-button');

  // Secondary buttons and styled links are separate, fully consistent groups (folded away)
  await expect(panel.locator('[data-cluster-id^="button:link:"]')).toHaveCount(1);
  await expect(panel.locator('[data-cluster-id^="button:button:md:#e5e7eb"]')).toHaveCount(1);
  await expect(panel.locator('[data-cluster-id^="input"]')).toHaveCount(1); // the checkbox is not clustered
});

test('screen-reader-only text is not clipped text, icon buttons form their own group, and one variant is one issue', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  const { tabId } = await openSite(context, serviceWorker, `${siteOrigin}/hidden-text-and-icons.html`, { width: 900, height: 700 });
  const panel = await openPanel(context, extensionId, tabId, siteOrigin);
  const issues = await scanViaUi(panel);

  expect(issues.filter((i) => i.ruleId === 'layout/clipped-text')).toEqual([]);

  // The 2 pill buttons differ from the 9 plain ones in radius, weight and padding: a single issue. The icon buttons are not part of that group.
  const component = issues.filter((i) => i.ruleId.startsWith('component/'));
  expect(component.map((i) => i.ruleId)).toEqual(['component/outlier-multiple']);
  expect(component[0]!.text).toContain('2 of 11 similar buttons');
});

test('cards and badges are grouped and a deviating one is an info finding', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  const { tabId } = await openSite(context, serviceWorker, `${siteOrigin}/cards-badges.html`, { width: 900, height: 700 });
  const panel = await openPanel(context, extensionId, tabId, siteOrigin);
  const issues = await scanViaUi(panel);

  const component = issues.filter((i) => i.ruleId.startsWith('component/'));
  expect(component.map((i) => i.ruleId)).toEqual(['component/outlier-multiple', 'component/outlier-multiple']);
  expect(component.every((i) => i.severity === 'info' && i.confidence === 'heuristic')).toBe(true);
  expect(component.map((i) => i.text).join(' ')).toMatch(/1 of 7 similar cards/);
  expect(component.map((i) => i.text).join(' ')).toMatch(/1 of 8 similar badges/);

  await openTab(panel, /^components/i);
  const cards = panel.locator('[data-testid="cluster"][data-cluster-id^="card:card:"]');
  await expect(cards).toContainText('7 instances');
  await expect(cards.getByTestId('outlier')).toContainText('#card-7');
  await expect(cards.getByTestId('outlier')).toContainText('box-shadow');
  const badges = panel.locator('[data-testid="cluster"][data-cluster-id^="badge:badge:"]');
  await expect(badges).toContainText('8 instances');
});

test('the stylesheet index finds hardcoded colors where the page defines a token, and only when it is certain', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  const { tabId } = await openSite(context, serviceWorker, `${siteOrigin}/tokens-hardcoded.html`, { width: 900, height: 700 });
  const panel = await openPanel(context, extensionId, tabId, siteOrigin);
  const issues = await scanViaUi(panel);
  const found = issues.filter((i) => i.ruleId === 'token/hardcoded-color');
  expect(found.map((i) => i.text.match(/#[0-9a-f]{6} is hardcoded where \S+ exists/)?.[0]).sort()).toEqual(['#2563eb is hardcoded where --brand exists', '#d1d5db is hardcoded where --line exists']);
  // exactly the 4 literal paragraphs (text, background, id rule) and the literal border: nothing for var(), the cascade winners, media, inline, @container or nesting
  const brand = found.find((i) => i.text.includes('#2563eb'))!;
  expect(brand.text).toContain('3 elements');
  expect(brand.confidence).toBe('likely');
});

test('a nested style rule makes the colors it could touch undecidable, so nothing is claimed', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  const { tabId } = await openSite(context, serviceWorker, `${siteOrigin}/tokens-nested.html`, { width: 900, height: 700 });
  const panel = await openPanel(context, extensionId, tabId, siteOrigin);
  const issues = await scanViaUi(panel);
  expect(issues.filter((i) => i.ruleId === 'token/hardcoded-color')).toEqual([]);
});
