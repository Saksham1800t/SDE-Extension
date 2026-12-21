// A baseline as a file (PLAN §14, v0.5): saved from one browser, imported into another. Pure: a baseline in, text out, and back.
//
// The file holds what a saved baseline holds and nothing else: no selectors, element ids or page text. Every string goes through
// the redactor on the way out. What comes back in is data from outside, so it is read strictly: a file that is not wholly
// readable is refused, because a finding silently dropped from it would later show up as a new one.
import { MAX_STORED_ISSUES, sanitizeBaselines } from '../../../analyzers/baseline';
import type { Baseline } from '../../../types/baseline';
import { clean } from './report-export';

export const BASELINE_FORMAT = 'sde-deslop-baseline';
export const BASELINE_FORMAT_VERSION = 1;
/** Far more than a full baseline needs; anything bigger is not one. */
export const MAX_BASELINE_FILE_BYTES = 2_000_000;
const MAX_STORED_CLUSTERS = 200;

export function toBaselineFile(baseline: Baseline, now: number): string {
  const out: Baseline = {
    ...baseline,
    name: clean(baseline.name),
    urlPattern: clean(baseline.urlPattern),
    issues: baseline.issues.slice(0, MAX_STORED_ISSUES).map((i) => ({ ...i, dedupeKey: clean(i.dedupeKey), ruleId: clean(i.ruleId), title: clean(i.title) })),
    clusters: baseline.clusters.slice(0, MAX_STORED_CLUSTERS).map((c) => ({ ...c, clusterId: clean(c.clusterId) })),
  };
  return `${JSON.stringify({ format: BASELINE_FORMAT, formatVersion: BASELINE_FORMAT_VERSION, exportedAt: new Date(now).toISOString(), baseline: out }, null, 2)}\n`;
}

export const baselineFileName = (now: number): string => `sde-deslop-baseline-${new Date(now).toISOString().slice(0, 10)}.json`;

export type BaselineFileResult = { baseline: Baseline; error: null } | { baseline: null; error: string };

const refuse = (error: string): BaselineFileResult => ({ baseline: null, error });
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const DAMAGED = 'That baseline file is damaged or was changed by hand, so it was not imported.';

export function readBaselineFile(text: string): BaselineFileResult {
  if (text.length > MAX_BASELINE_FILE_BYTES) return refuse('That file is too large to be a baseline.');
  let doc: unknown;
  try {
    doc = JSON.parse(text.replace(/^\uFEFF/, '')); // some editors add a byte-order mark
  } catch {
    return refuse('That is not a JSON file.');
  }
  if (!isRecord(doc)) return refuse('That is not a baseline file.');
  if (doc.format === 'sde-deslop-report' || doc.format === 'sde-deslop-comparison') return refuse('That is an exported report. Import takes a baseline file, saved with "Download" on this tab.');
  if (doc.format !== BASELINE_FORMAT) return refuse('That is not a baseline file.');
  if (typeof doc.formatVersion === 'number' && doc.formatVersion > BASELINE_FORMAT_VERSION) return refuse('That file was saved by a newer version of SDE-Deslop. Update to import it.');
  if (doc.formatVersion !== BASELINE_FORMAT_VERSION || !isRecord(doc.baseline)) return refuse(DAMAGED);

  const raw = doc.baseline;
  const read = sanitizeBaselines([raw])[0];
  if (!read || !read.id || !read.name.trim()) return refuse(DAMAGED);
  const count = (v: unknown): number => (Array.isArray(v) ? v.length : -1);
  if (read.issues.length !== count(raw.issues) || read.clusters.length !== count(raw.clusters)) return refuse(DAMAGED);
  if (read.score < 0 || read.score > 100) return refuse(DAMAGED);
  // A pattern made only of wildcards would attach this baseline to every page.
  if (!/^(https?|file):\/\//i.test(read.urlPattern) || read.urlPattern.replace(/^(https?|file):\/\//i, '').replace(/\*/g, '').length === 0) return refuse(DAMAGED);
  return { baseline: read, error: null };
}
