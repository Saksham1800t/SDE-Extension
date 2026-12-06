import { useSyncExternalStore } from 'react';
import { propertiesOf } from '../../../analyzers/component-cluster';
import type { ComponentCluster } from '../../../types/audit';
import { itemsForCluster, overlayStore } from '../stores/overlay-store';
import { Badge, btnPressed, btnSecondary, CheckCircleIcon, ChevronIcon, ClipboardIcon, EyeIcon, SectionTitle, StateCard, type Tone } from './ui';

function variantLabel(clusterId: string): string {
  const v = clusterId.split(':').slice(3).join(':').replace(/:icon$/, '');
  return v === 'transparent' ? 'no background' : v;
}

function ClusterCard({ cluster, onCopyCluster }: { cluster: ComponentCluster; onCopyCluster?: (clusterId: string) => void }) {
  const { activeKey } = useSyncExternalStore(overlayStore.subscribe, overlayStore.getState);
  const active = activeKey === cluster.clusterId;
  const score = cluster.consistencyScore;
  const tone: Tone = score < 90 ? 'err' : score < 100 ? 'warn' : 'ok';
  const barCls = score < 90 ? 'bg-err-bar' : score < 100 ? 'bg-warn-bar' : 'bg-ok-bar';
  const form = cluster.clusterId.split(':')[1] ?? '';
  const swatch = variantLabel(cluster.clusterId);
  return (
    <li className="flex flex-col gap-3 rounded-lg border border-line bg-surface p-3 transition hover:-translate-y-0.5 hover:border-accent-line hover:shadow-[0_8px_20px_-8px_var(--accent-glow)]" data-testid="cluster" data-cluster-id={cluster.clusterId} data-score={score}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {swatch.startsWith('#') && <span className="h-4 w-4 rounded border border-line-strong" style={{ backgroundColor: swatch }} aria-hidden />}
          <h4 className="font-bold">
            {cluster.componentType} <span className="font-normal text-fg-2">· {cluster.sizeBucket} · {form === 'aria' ? 'custom role' : form === 'link' ? 'styled link' : form === 'card' || form === 'badge' ? 'detected by style' : `<${form}>`}{cluster.clusterId.endsWith(':icon') ? ' · icon-only' : ''}</span>
          </h4>
          <span className="text-xs text-fg-2">{cluster.totalInstances} instance{cluster.totalInstances === 1 ? '' : 's'}</span>
          <Badge tone="accent" className="!font-medium">{cluster.detectionConfidence}</Badge>
        </div>
        <Badge tone={tone} className="!text-sm tabular-nums">{score}% consistent</Badge>
      </div>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-line" aria-hidden>
        <div className={`h-full rounded-full ${barCls}`} style={{ width: `${score}%` }} />
      </div>

      <div className="flex flex-col gap-1 rounded-md border border-line bg-panel p-2.5">
        <span className="text-xs font-semibold uppercase tracking-wide text-fg-3">Recommended spec (most common values)</span>
        <table className="w-full text-left text-xs">
          <caption className="sr-only">Recommended spec</caption>
          <thead className="text-fg-3"><tr><th className="pr-3 font-medium">Property</th><th className="pr-3 font-medium">Most common</th><th className="font-medium">Agreement</th></tr></thead>
          <tbody>
            {propertiesOf(cluster.componentType).map((p) => {
              const s = cluster.recommendedSpec[p];
              return s && (
                <tr key={p}><td className="pr-3 py-0.5">{p}</td><td className="pr-3 py-0.5 font-mono">{s.value}</td><td className="py-0.5">{Math.round(s.share * 100)}%</td></tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {cluster.outliers.length > 0 && (
        <div className="flex flex-col gap-2">
          <span className="text-xs font-semibold uppercase tracking-wide text-fg-3">Outliers ({cluster.outliers.length})</span>
          <ul className="flex flex-col gap-2" data-testid="outliers">
            {cluster.outliers.map((o) => (
              <li key={o.elementId} className="flex flex-col gap-2 rounded-md border border-warn-line bg-panel p-2.5" data-testid="outlier">
                <p className="break-all rounded border border-line bg-surface px-2 py-1 font-mono text-xs text-fg-2">
                  {o.selector}
                  {o.sourceHint && <span className="ml-1 text-fg-3">({o.sourceHint})</span>}
                </p>
                <ul className="flex flex-col gap-1.5 font-mono text-xs">
                  {Object.entries(o.diffs).map(([prop, d]) => (
                    <li key={prop} className="rounded bg-surface px-2 py-1">
                      {prop}: <span className="text-err line-through">{d.actual}</span> → <span className="font-semibold text-ok">{d.expected}</span>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" aria-pressed={active} onClick={() => overlayStore.toggle(cluster.clusterId, itemsForCluster(cluster))} className={active ? btnPressed : btnSecondary}>
              <EyeIcon size={13} />
              {active ? 'Hide outliers' : 'Show outliers on page'}
            </button>
            {onCopyCluster && (
              <button type="button" onClick={() => onCopyCluster(cluster.clusterId)} className={btnSecondary}>
                <ClipboardIcon size={13} />
                Copy fix prompt…
              </button>
            )}
          </div>
        </div>
      )}
    </li>
  );
}

/** Clusters arrive worst-first. Fully consistent ones are folded away so problems stay on top. */
export function ComponentReport({ clusters, onCopyCluster }: { clusters: ComponentCluster[]; onCopyCluster?: (clusterId: string) => void }) {
  const withOutliers = clusters.filter((c) => c.outliers.length > 0);
  const consistent = clusters.filter((c) => c.outliers.length === 0);
  return (
    <section data-testid="components" aria-label="Components" className="flex flex-col gap-3">
      <SectionTitle aside={<span className="text-xs text-fg-3">{clusters.length} group{clusters.length === 1 ? '' : 's'} · worst first</span>}>Components</SectionTitle>
      {clusters.length === 0 && (
        <StateCard icon={<CheckCircleIcon size={20} />} title="No components found">
          <p className="max-w-[340px] text-sm text-fg-2">No buttons, form fields, cards or badges found.</p>
        </StateCard>
      )}
      {withOutliers.length > 0 && <ul className="flex flex-col gap-2.5">{withOutliers.map((c) => <ClusterCard key={c.clusterId} cluster={c} {...(onCopyCluster ? { onCopyCluster } : {})} />)}</ul>}
      {consistent.length > 0 && (
        <details className="rounded-lg border border-line bg-surface">
          <summary className="flex min-h-9 cursor-pointer items-center justify-between px-3 py-2 text-sm font-semibold">
            <span>{consistent.length} consistent group{consistent.length === 1 ? '' : 's'}</span>
            <ChevronIcon className="text-fg-3" />
          </summary>
          <ul className="flex flex-col gap-2.5 border-t border-line p-3">{consistent.map((c) => <ClusterCard key={c.clusterId} cluster={c} />)}</ul>
        </details>
      )}
    </section>
  );
}
