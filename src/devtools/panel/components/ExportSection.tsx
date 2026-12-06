import { useState } from 'react';
import type { AuditReport } from '../../../types/audit';
import { downloadText } from '../utils/download';
import { EXPORT_FORMATS, exportFileName, renderExport, type ExportFormat, type ExportOptions } from '../utils/report-export';
import { btnSecondary, SectionTitle } from './ui';

interface ControlsProps {
  title: string;
  blurb: string;
  /** Nothing is offered until what is exported is final. */
  ready: boolean;
  /** Prefix of the test ids: "export" gives export-format, export-url and export-download. */
  idPrefix: string;
  build: (format: ExportFormat, opts: ExportOptions) => { text: string; fileName: string };
}

/** A format, whether to put the page address in, and a download button. Nothing is copied or sent; the text is redacted again on the way out. */
export function ExportControls({ title, blurb, ready, idPrefix, build }: ControlsProps) {
  const [format, setFormat] = useState<ExportFormat>('markdown');
  const [includeUrl, setIncludeUrl] = useState(true);

  const save = () => {
    const now = Date.now();
    const meta = EXPORT_FORMATS.find((f) => f.id === format)!;
    const { text, fileName } = build(format, { includeUrl, now });
    downloadText(text, fileName, meta.mime);
  };

  return (
    <div className="space-y-2" data-testid={`${idPrefix}-section`}>
      <SectionTitle>{title}</SectionTitle>
      <p className="text-sm text-fg-2">{blurb}</p>
      <div className="flex flex-wrap items-center gap-2">
        <select value={format} onChange={(e) => setFormat(e.target.value as ExportFormat)} aria-label="Export format" className="rounded-md border border-line-strong bg-surface px-2 py-1.5 text-sm" data-testid={`${idPrefix}-format`}>
          {EXPORT_FORMATS.map((f) => (
            <option key={f.id} value={f.id}>{f.label}</option>
          ))}
        </select>
        <label className="flex items-center gap-1.5 text-sm">
          <input type="checkbox" checked={includeUrl} onChange={(e) => setIncludeUrl(e.target.checked)} data-testid={`${idPrefix}-url`} />
          Include the page address
        </label>
        <button type="button" className={btnSecondary} disabled={!ready} onClick={save} data-testid={`${idPrefix}-download`}>
          Download
        </button>
      </div>
      {!ready && <p className="text-xs text-fg-2">Available once the scan and the accessibility checks have finished.</p>}
    </div>
  );
}

interface Props {
  report: AuditReport;
  /** The whole page is scanned and the accessibility checks are done: an export of anything less would be misleading. */
  complete: boolean;
}

/** Saves the finished report as a file. */
export function ExportSection({ report, complete }: Props) {
  return (
    <ExportControls
      title="Export this report"
      blurb="Saves a file with the score, the findings and the component groups. It has no page text, element references or styles, and secrets are masked. Nothing is copied or sent anywhere."
      ready={complete}
      idPrefix="export"
      build={(format, opts) => ({ text: renderExport(report, format, opts), fileName: exportFileName(format, opts.now) })}
    />
  );
}
