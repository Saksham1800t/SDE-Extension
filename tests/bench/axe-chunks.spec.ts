// Total axe time and the longest main-thread block for the page, for the chunk size this build uses (unthrottled).
// Usage: set AXE_BENCH_NODES (default 4000); rebuild with a different `axeChunkSize` to compare.
import { test } from '../e2e/fixtures';
import { openPanel, runAxe, scan } from '../e2e/helpers';

const NODES = Number(process.env.AXE_BENCH_NODES ?? 4000);

test(`axe on ${NODES} nodes`, async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  test.setTimeout(240_000);
  const site = await context.newPage();
  await site.setViewportSize({ width: 1280, height: 800 });
  await site.addInitScript(() => {
    const w = window as unknown as { __loaf: number[] };
    w.__loaf = [];
    new PerformanceObserver((l) => { for (const e of l.getEntries()) w.__loaf.push(e.duration); }).observe({ type: 'long-animation-frame', buffered: true });
  });
  site.on('console', (m) => { if (m.text().includes('uilint-timing')) console.log('AXEBENCH ' + m.text()); });
  await site.goto(`${siteOrigin}/gen/stress-${NODES}.html`);
  const tabId = await serviceWorker.evaluate(async (u) => (await chrome.tabs.query({ url: u }))[0]?.id ?? -1, site.url());
  const panel = await openPanel(context, extensionId, tabId, siteOrigin);
  await panel.getByRole('button', { name: /enable scanning/i }).click();
  await panel.getByRole('button', { name: /scan page/i }).waitFor();
  await site.bringToFront();
  await scan(panel, tabId);
  const runs: number[] = [];
  let worst = 0;
  for (let i = 0; i < 2; i++) {
    await site.evaluate(() => { (window as unknown as { __loaf: number[] }).__loaf.length = 0; });
    const r = await runAxe(panel, tabId, 200_000);
    runs.push(r.wallMs);
    await site.waitForTimeout(300);
    worst = Math.max(worst, await site.evaluate(() => Math.max(0, ...(window as unknown as { __loaf: number[] }).__loaf)));
  }
  console.log(`AXEBENCH nodes=${NODES} wallMs=${runs.map(Math.round).join(',')} longestFrameMs=${Math.round(worst)}`);
});
