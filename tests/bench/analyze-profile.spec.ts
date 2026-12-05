// CPU profile of analyze() on a real 10k-element snapshot taken through the extension. Prints self time by function.
import { Session } from 'node:inspector/promises';
import { writeFileSync } from 'node:fs';
import { test } from '../e2e/fixtures';
import { openPanel, scan } from '../e2e/helpers';
import { analyze } from '../../src/analyzers';
import type { FrameSnapshot } from '../../src/types/snapshot';

interface ProfileNode { id: number; callFrame: { functionName: string; url: string; lineNumber: number } }
interface Profile { nodes: ProfileNode[]; samples: number[]; timeDeltas: number[] }

test('profile: analyze() on 10k elements', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  test.setTimeout(240_000);
  const site = await context.newPage();
  await site.setViewportSize({ width: 1280, height: 800 });
  await site.goto(`${siteOrigin}/gen/stress-10000.html`);
  const tabId = await serviceWorker.evaluate(async (u) => (await chrome.tabs.query({ url: u }))[0]?.id ?? -1, site.url());
  const panel = await openPanel(context, extensionId, tabId, siteOrigin);
  await panel.getByRole('button', { name: /enable scanning/i }).click();
  await panel.getByRole('button', { name: /scan page/i }).waitFor();
  await site.bringToFront();
  const raw = await scan(panel, tabId);
  const frames: FrameSnapshot[] = Object.entries(raw).map(([id, f]) => ({ frameId: Number(id), ...f.meta!, elements: f.elements }));
  writeFileSync('D:/dev-cache/tmp/snapshot-10k.json', JSON.stringify(frames));

  analyze(frames, false); // warm
  const times: number[] = [];
  const s = new Session();
  s.connect();
  await s.post('Profiler.enable');
  await s.post('Profiler.setSamplingInterval', { interval: 200 });
  await s.post('Profiler.start');
  for (let i = 0; i < 5; i++) { const t = performance.now(); analyze(frames, false); times.push(performance.now() - t); }
  const { profile } = (await s.post('Profiler.stop')) as unknown as { profile: Profile };
  console.log(`ANALYZE runs ms: ${times.map((t) => Math.round(t)).join(', ')}`);
  const byId = new Map(profile.nodes.map((n) => [n.id, n]));
  const self = new Map<string, number>();
  let total = 0;
  profile.samples.forEach((id, i) => {
    const dt = profile.timeDeltas[i] ?? 0;
    const f = byId.get(id)!.callFrame;
    const key = `${f.functionName || '(anon)'}  ${f.url.split('/').slice(-2).join('/').slice(-48)}:${f.lineNumber}`;
    self.set(key, (self.get(key) ?? 0) + dt);
    total += dt;
  });
  for (const [k, us] of [...self.entries()].sort((a, b) => b[1] - a[1]).slice(0, 22)) console.log(`ANALYZE ${String(Math.round(us / 5000)).padStart(5)} ms/run  ${((us / total) * 100).toFixed(1).padStart(5)}%  ${k}`);
});
