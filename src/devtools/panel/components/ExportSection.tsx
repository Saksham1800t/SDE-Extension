import { useState } from 'react';
import type { AuditReport } from '../../../types/audit';
import { downloadText } from '../utils/download';
import { EXPORT_FORMATS, exportFileName, renderExport, type ExportFormat } from '../utils/report-export';
import { btnSecondary, SectionTitle } from './ui';

interface Props {
  report: AuditReport;
  /** The whole page is scanned and the accessibility checks are done: an export of anything less would be misleading. */
  complete: boolean;
}

/** Saves the finished report as a file. Nothing is copied or sent; the text is redacted again on the way out. */
export function ExportSection({ report, complete }: Props) {
  const [format, setFormat] = useState<ExportFormat>('markdown');
  const [includeUrl, setIncludeUrl] = useState(true);

  const save = () => {
    const now = Date.now();
    const meta = EXPORT_FORMATS.find((f) => f.id === format)!;
    downloadText(renderExport(report, format, { includeUrl, now }), exportFileName(format, now), meta.mime);
  };

  return (
    <div className="space-y-2" data-testid="export-section">
      <SectionTitle>Export this report</SectionTitle>
      <p className="text-sm text-fg-2">
        Saves a file with the score, the findings and the component groups. It has no page text, element references or styles, and secrets are masked. Nothing is copied or sent anywhere.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <select value={format} onChange={(e) => setFormat(e.target.value as ExportFormat)} aria-label="Export format" className="rounded-md border border-line-strong bg-surface px-2 py-1.5 text-sm" data-testid="export-format">
          {EXPORT_FORMATS.map((f) => (
            <option key={f.id} value={f.id}>{f.label}</option>
          ))}
        </select>
        <label className="flex items-center gap-1.5 text-sm">
          <input type="checkbox" checked={includeUrl} onChange={(e) => setIncludeUrl(e.target.checked)} data-testid="export-url" />
          Include the page address
        </label>
        <button type="button" className={btnSecondary} disabled={!complete} onClick={save} data-testid="export-download">
          Download
        </button>
      </div>
      {!complete && <p className="text-xs text-fg-2">Available once the scan and the accessibility checks have finished.</p>}
    </div>
  );
}
