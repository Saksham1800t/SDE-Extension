// Diagnostic: screenshots of the panel in light/dark at 700 and 420 px, for each tab, into test-results/panel-shots (not a store asset).
import { mkdirSync } from 'node:fs';
import { test } from '../e2e/fixtures';
import { openPanel, openSite, openTab, scanAndWait } from '../e2e/helpers';

const OUT = 'test-results/panel-shots';

test('panel shots', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  test.setTimeout(120_000);
  mkdirSync(OUT, { recursive: true });
  const { tabId } = await openSite(context, serviceWorker, `${siteOrigin}/corpus/saas-landing.html`, { width: 1280, height: 800 });
  const panel = await openPanel(context, extensionId, tabId, siteOrigin);
  await panel.setViewportSize({ width: 700, height: 900 });
  await panel.screenshot({ path: `${OUT}/0-ungranted-or-ready.png` });
  await scanAndWait(panel);
  for (const [theme, width] of [['light', 700], ['dark', 700], ['light', 420], ['dark', 420]] as const) {
    await panel.emulateMedia({ colorScheme: theme });
    await panel.setViewportSize({ width, height: 900 });
    for (const [name, tab] of [['health', /^health/i], ['issues', /^issues/i], ['components', /^components/i], ['review', /^needs review/i]] as const) {
      await openTab(panel, tab);
      await panel.waitForTimeout(400);
      await panel.screenshot({ path: `${OUT}/${theme}-${width}-${name}.png` });
    }
  }
});
