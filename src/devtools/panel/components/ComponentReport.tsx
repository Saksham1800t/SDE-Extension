import { useSyncExternalStore } from 'react';
import { CLUSTER_PROPERTIES } from '../../../analyzers/component-cluster';
import type { ComponentCluster } from '../../../types/audit';
import { itemsForCluster, overlayStore } from '../stores/overlay-store';

function variantLabel(clusterId: string): string {
  const v = clusterId.split(':').slice(3).join(':');
  return v === 'transparent' ? 'no background' : v;
}

function ClusterCard({ cluster, onCopyCluster }: { cluster: ComponentCluster; onCopyCluster?: (clusterId: string) => void }) {
  const { activeKey } = useSyncExternalStore(overlayStore.subscribe, overlayStore.getState);
  const active = activeKey === cluster.clusterId;
  const score = cluster.consistencyScore;
  const form = cluster.clusterId.split(':')[1] ?? '';
  const swatch = variantLabel(cluster.clusterId);
  return (
    <li className="rounded border border-neutral-200 p-3" data-testid="cluster" data-cluster-id={cluster.clusterId} data-score={score}>
      <div className="flex flex-wrap items-center gap-2">
        {swatch.startsWith('#') && <span className="h-4 w-4 rounded border border-neutral-300" style={{ backgroundColor: swatch }} aria-hidden />}
        <h4 className="font-medium">
          {cluster.componentType} <span className="font-normal text-neutral-600">· {cluster.sizeBucket} · {form === 'aria' ? 'custom role' : form === 'link' ? 'styled link' : `<${form}>`}</span>
        </h4>
        <span className="text-xs text-neutral-600">{cluster.totalInstances} instance{cluster.totalInstances === 1 ? '' : 's'}</span>
        <span className="rounded bg-neutral-100 px-1.5 py-0.5 text-xs text-neutral-700">{cluster.detectionConfidence}</span>
        {cluster.outliers.length > 0 && (
          <button
            type="button"
            aria-pressed={active}
            onClick={() => overlayStore.toggle(cluster.clusterId, itemsForCluster(cluster))}
            className={`ml-auto rounded border px-2 py-0.5 text-xs ${active ? 'border-neutral-900 bg-neutral-900 text-white' : 'border-neutral-300 hover:bg-neutral-100'}`}
          >
            {active ? 'Hide outliers' : 'Show outliers on page'}
          </button>
        )}
        {cluster.outliers.length > 0 && onCopyCluster && (
          <button type="button" onClick={() => onCopyCluster(cluster.clusterId)} className="rounded border border-neutral-300 px-2 py-0.5 text-xs hover:bg-neutral-100">
            Copy fix prompt…
          </button>
        )}
        <span className={`${cluster.outliers.length > 0 ? '' : 'ml-auto '}text-sm font-semibold tabular-nums ${score < 90 ? 'text-red-700' : score < 100 ? 'text-amber-800' : 'text-green-700'}`}>{score}</span>
      </div>
      <div className="mt-1 h-1.5 w-full overflow-hidden rounded bg-neutral-100" aria-hidden>
        <div className="h-full bg-neutral-700" style={{ width: `${score}%` }} />
      </div>

      <table className="mt-2 w-full text-left text-xs">
        <caption className="sr-only">Recommended spec</caption>
        <thead className="text-neutral-600"><tr><th className="pr-3 font-medium">Property</th><th className="pr-3 font-medium">Most common</th><th className="font-medium">Agreement</th></tr></thead>
        <tbody>
          {CLUSTER_PROPERTIES.map((p) => {
            const s = cluster.recommendedSpec[p];
            return s && (
              <tr key={p}><td className="pr-3">{p}</td><td className="pr-3 font-mono">{s.value}</td><td>{Math.round(s.share * 100)}%</td></tr>
            );
          })}
        </tbody>
      </table>

      {cluster.outliers.length > 0 && (
        <ul className="mt-2 space-y-1" data-testid="outliers">
          {cluster.outliers.map((o) => (
            <li key={o.elementId} className="text-xs" data-testid="outlier">
              <span className="break-all font-mono text-neutral-700">{o.selector}</span>
              {o.sourceHint && <span className="ml-1 text-neutral-500">({o.sourceHint})</span>}
              <ul className="ml-3 list-disc">
                {Object.entries(o.diffs).map(([prop, d]) => (
                  <li key={prop}>{prop}: <span className="font-mono text-red-700">{d.actual}</span> → <span className="font-mono">{d.expected}</span></li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

/** Clusters arrive worst-first. Fully consistent ones are folded away so problems stay on top. */
export function ComponentReport({ clusters, onCopyCluster }: { clusters: ComponentCluster[]; onCopyCluster?: (clusterId: string) => void }) {
  const withOutliers = clusters.filter((c) => c.outliers.length > 0);
  const consistent = clusters.filter((c) => c.outliers.length === 0);
  return (
    <section data-testid="components" aria-label="Components">
      <h3 className="mb-2 text-sm font-semibold">
        Components <span className="font-normal text-neutral-600">({clusters.length} group{clusters.length === 1 ? '' : 's'})</span>
      </h3>
      {clusters.length === 0 && <p className="text-neutral-600">No buttons or form fields found.</p>}
      {withOutliers.length > 0 && <ul className="space-y-2">{withOutliers.map((c) => <ClusterCard key={c.clusterId} cluster={c} {...(onCopyCluster ? { onCopyCluster } : {})} />)}</ul>}
      {consistent.length > 0 && (
        <details className="mt-2">
          <summary className="cursor-pointer text-xs text-neutral-700">{consistent.length} consistent group{consistent.length === 1 ? '' : 's'}</summary>
          <ul className="mt-2 space-y-2">{consistent.map((c) => <ClusterCard key={c.clusterId} cluster={c} />)}</ul>
        </details>
      )}
    </section>
  );
}
