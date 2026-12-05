import type { DiscoveredPatterns } from '../../../types/tokens';

const ROLE_LABEL: Record<string, string> = { surface: 'Surface', text: 'Text', accent: 'Accent', border: 'Border', unknown: 'Other' };

function Section({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="rounded border border-neutral-200 p-3">
      <h3 className="text-sm font-semibold">{title}</h3>
      {hint && <p className="mb-2 text-xs text-neutral-600">{hint}</p>}
      {children}
    </section>
  );
}

export function DiscoveryPanel({ discovered: d }: { discovered: DiscoveredPatterns }) {
  const { palette, spacing, typeScale, fontFamilies, radii } = d;
  return (
    <div className="space-y-3" data-testid="discovery">
      <p className="text-xs text-neutral-600">
        Inferred from the rendered page. These are suggestions, never enforced.
      </p>

      <Section title="Palette" hint="Colors within ΔE 2.3 are merged. Weight is area for backgrounds, text length for text.">
        {palette.length === 0 ? (
          <p className="text-neutral-600">No colors found.</p>
        ) : (
          <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4" data-testid="palette">
            {palette.slice(0, 12).map((p) => (
              <li key={p.value} className="flex items-center gap-2" title={p.mergedValues.length ? `Merged with ${p.mergedValues.join(', ')}` : undefined}>
                <span className="h-6 w-6 shrink-0 rounded border border-neutral-300" style={{ backgroundColor: p.value }} aria-hidden />
                <span className="min-w-0 text-xs">
                  <span className="block font-mono">{p.value}</span>
                  <span className="block text-neutral-600">
                    {ROLE_LABEL[p.roleHint]} · {(p.usageWeight * 100).toFixed(1)}%
                  </span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title="Spacing" hint="Padding, margin and gap values in px.">
        {spacing.scale.length === 0 ? (
          <p className="text-neutral-600">No spacing values found.</p>
        ) : (
          <>
            <p data-testid="spacing-base">
              {spacing.base !== null ? `${spacing.base}px base` : 'No consistent base'} · {(spacing.coverage * 100).toFixed(0)}% of values fit
            </p>
            <p className="mt-1 flex flex-wrap gap-1">
              {spacing.scale.map((s) => (
                <span key={s} className="rounded bg-neutral-100 px-1.5 py-0.5 font-mono text-xs">{s}</span>
              ))}
            </p>
          </>
        )}
      </Section>

      <Section title="Type scale">
        <p data-testid="type-ratio">
          {typeScale.ratio !== null ? `Modular ratio ≈ ${typeScale.ratio} (R² ${typeScale.fit})` : 'No consistent ratio'}
        </p>
        {typeScale.steps.length > 0 && (
          <table className="mt-2 w-full text-left text-xs">
            <thead className="text-neutral-600">
              <tr><th className="pr-3 font-medium">Size</th><th className="pr-3 font-medium">Weight</th><th className="pr-3 font-medium">Line height</th><th className="font-medium">Uses</th></tr>
            </thead>
            <tbody>
              {typeScale.steps.slice(0, 12).map((s) => (
                <tr key={`${s.fontSize}-${s.fontWeight}-${s.lineHeight}`}>
                  <td className="pr-3 font-mono">{s.fontSize}px</td><td className="pr-3 font-mono">{s.fontWeight}</td>
                  <td className="pr-3 font-mono">{s.lineHeight}px</td><td>{s.count}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>

      <div className="grid gap-3 sm:grid-cols-2">
        <Section title="Font families">
          {fontFamilies.length === 0 ? <p className="text-neutral-600">None found.</p> : (
            <ul className="text-xs">{fontFamilies.map((f) => <li key={f.family}>{f.family} <span className="text-neutral-600">× {f.count}</span></li>)}</ul>
          )}
        </Section>
        <Section title="Radii">
          {radii.length === 0 ? <p className="text-neutral-600">None found.</p> : (
            <ul className="text-xs">{radii.slice(0, 8).map((r) => <li key={r.value}><span className="font-mono">{r.value}px</span> <span className="text-neutral-600">× {r.count}</span></li>)}</ul>
          )}
        </Section>
      </div>
    </div>
  );
}
