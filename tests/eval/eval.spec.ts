// The eval gate (PLAN §13.3): scan every corpus page through the real extension, judge each finding against its labels,
// and fail on precision, recall or unlabeled findings. Run with `npm run eval`. The report lands in tests/eval/report/.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { test, expect } from '../e2e/fixtures';
import { openPanel, openSite, openTab, scanAndWait } from '../e2e/helpers';
import { classify, gate, recall, renderMarkdown, summarize, type Finding, type SiteLabels, type SiteResult } from './precision';

const CORPUS = resolve('tests/eval/corpus');
const REPORT = resolve('tests/eval/report');
const labelFiles = readdirSync(CORPUS).filter((f) => f.endsWith('.labels.json')).sort();

interface RawIssue {
  ruleId: string;
  confidence: string;
  severity: string;
  outcome: string;
  title: string;
  occurrences: number;
  selectors: string[];
}

test.describe.configure({ mode: 'serial' });

for (const file of labelFiles) {
  const labels = JSON.parse(readFileSync(join(CORPUS, file), 'utf8')) as SiteLabels;

  test(`scan ${labels.id} (${labels.stack})`, async ({ context, extensionId, serviceWorker, siteOrigin }) => {
    const { tabId } = await openSite(context, serviceWorker, `${siteOrigin}/corpus/${labels.id}.html`, labels.viewport);
    const panel = await openPanel(context, extensionId, tabId, siteOrigin);
    await scanAndWait(panel);
    if (labels.tokens) {
      // Through the settings screen, as a person would; the scan on screen is re-scored without a rescan.
      await panel.getByTestId('settings-toggle').click();
      await panel.getByTestId('tokens-input').fill(labels.tokens);
      await panel.getByTestId('tokens-import').click();
      await expect(panel.getByTestId('tokens-current')).toBeVisible();
      await panel.getByTestId('settings-done').click();
    }

    const score = Number(await panel.getByTestId('score').getAttribute('data-score'));
    const read = async (): Promise<RawIssue[]> =>
      panel.getByTestId('issue').evaluateAll((nodes) =>
        nodes.map((n) => ({
          ruleId: n.getAttribute('data-rule-id') ?? '',
          confidence: n.getAttribute('data-confidence') ?? '',
          severity: n.getAttribute('data-severity') ?? '',
          outcome: n.getAttribute('data-outcome') ?? '',
          title: n.getAttribute('data-title') ?? '',
          occurrences: Number(n.getAttribute('data-occurrences') ?? '1'),
          selectors: (n.getAttribute('data-selectors') ?? '').split(' | ').filter(Boolean),
        })),
      );
    await openTab(panel, /^issues/i);
    const failing = await read();
    await openTab(panel, /^needs review/i);
    const review = await read();

    const findings: Finding[] = failing.map((i) => ({ ruleId: i.ruleId, confidence: i.confidence as Finding['confidence'], severity: i.severity, title: i.title, selectors: i.selectors, occurrences: i.occurrences }));
    const result: SiteResult = { id: labels.id, kind: labels.kind, stack: labels.stack, score, classified: classify(findings, labels), recall: recall(labels.seeded, findings), needsReview: review.length };
    mkdirSync(join(REPORT, 'sites'), { recursive: true });
    writeFileSync(join(REPORT, 'sites', `${labels.id}.json`), JSON.stringify({ result, needsReview: review }, null, 2));

    const bad = result.classified.filter((c) => c.verdict === 'unlabeled').length;
    console.log(`EVAL ${labels.id}: score=${score} findings=${findings.length} unlabeled=${bad} seeded=${result.recall.found}/${result.recall.total} needsReview=${review.length}`);
  });
}

test('gate: precision, recall and labels', async () => {
  const results = labelFiles.map((f) => {
    const id = f.replace('.labels.json', '');
    return (JSON.parse(readFileSync(join(REPORT, 'sites', `${id}.json`), 'utf8')) as { result: SiteResult }).result;
  });
  expect(results).toHaveLength(labelFiles.length);

  const summary = summarize(results);
  const verdict = gate(summary, { allowUnlabeled: process.env.EVAL_ALLOW_UNLABELED === '1' });
  const markdown = renderMarkdown(summary, results, verdict);
  writeFileSync(join(REPORT, 'latest.md'), markdown);
  writeFileSync(join(REPORT, 'latest.json'), JSON.stringify({ summary, gate: verdict }, null, 2));
  console.log('\n' + markdown);

  expect(verdict.failures, 'eval gate').toEqual([]);
});
