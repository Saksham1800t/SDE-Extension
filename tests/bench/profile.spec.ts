// CPU profile of the content script during a 10k-node scan through the real extension (unthrottled).
// Build unminified first for readable names:  npx vite build --minify false   then   npx playwright test --project=bench --grep profile
import { test } from '../e2e/fixtures';
import { openPanel, timedScan } from '../e2e/helpers';

interface ProfileNode { id: number; callFrame: { functionName: string; url: string; lineNumber: number }; children?: number[] }
interface Profile { nodes: ProfileNode[]; samples: number[]; timeDeltas: number[] }

test('profile: content script during a 10k scan', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  const site = await context.newPage();
  await site.setViewportSize({ width: 1280, height: 800 });
  await site.goto(`${siteOrigin}/gen/stress-10000.html`);
  const tabId = await serviceWorker.evaluate(async (u) => (await chrome.tabs.query({ url: u }))[0]?.id ?? -1, site.url());
  const panel = await openPanel(context, extensionId, tabId, siteOrigin);
  await panel.getByRole('button', { name: /enable scanning/i }).click();
  await panel.getByRole('button', { name: /scan page/i }).waitFor();
  await site.bringToFront();
  await timedScan(panel, tabId); // warm up

  const cdp = await context.newCDPSession(site);
  await cdp.send('Profiler.enable');
  await cdp.send('Profiler.setSamplingInterval', { interval: 200 });
  const runs: number[] = [];
  await cdp.send('Profiler.start');
  for (let i = 0; i < 3; i++) runs.push((await timedScan(panel, tabId)).collectMs);
  const { profile } = (await cdp.send('Profiler.stop')) as unknown as { profile: Profile };
  console.log(`PROFILE collectMs runs: ${runs.map((r) => Math.round(r)).join(', ')}`);

  const byId = new Map(profile.nodes.map((n) => [n.id, n]));
  const self = new Map<string, number>();
  let total = 0;
  profile.samples.forEach((id, i) => {
    const dt = profile.timeDeltas[i] ?? 0;
    const f = byId.get(id)!.callFrame;
    const key = `${f.functionName || '(anon)'}  ${f.url.split('/').slice(-1)[0]?.slice(0, 40) ?? ''}:${f.lineNumber}`;
    self.set(key, (self.get(key) ?? 0) + dt);
    total += dt;
  });
  const top = [...self.entries()].sort((a, b) => b[1] - a[1]).slice(0, 30);
  console.log(`PROFILE total sampled ms: ${Math.round(total / 1000)}`);
  for (const [k, us] of top) console.log(`PROFILE ${String(Math.round(us / 1000)).padStart(6)} ms  ${((us / total) * 100).toFixed(1).padStart(5)}%  ${k}`);
});
