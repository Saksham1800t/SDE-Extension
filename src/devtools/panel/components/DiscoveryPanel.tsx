import type { DiscoveredPatterns } from '../../../types/tokens';
import { SectionTitle } from './ui';

const ROLE_LABEL: Record<string, string> = { surface: 'Surface', text: 'Text', accent: 'Accent', border: 'Border', unknown: 'Other' };

function Section({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <SectionTitle>{title}</SectionTitle>
      {hint && <p className="text-xs italic text-fg-3">{hint}</p>}
      {children}
    </section>
  );
}

const None = ({ children }: { children: React.ReactNode }) => <p className="text-sm text-fg-2">{children}</p>;

export function DiscoveryPanel({ discovered: d }: { discovered: DiscoveredPatterns }) {
  const { palette, spacing, typeScale, fontFamilies, radii } = d;
  const maxSpacing = Math.max(1, ...spacing.scale);
  return (
    <div className="space-y-4" data-testid="discovery">
      <Section title="Palette" hint="Colors within ΔE 2.3 are merged. Weight is area for backgrounds, text length for text.">
        {palette.length === 0 ? (
          <None>No colors found.</None>
        ) : (
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(126px,1fr))] gap-2" data-testid="palette">
            {palette.slice(0, 12).map((p) => (
              <li key={p.value} className="flex min-h-11 items-center gap-2 rounded-lg border border-line bg-surface p-2 transition hover:-translate-y-0.5 hover:border-accent-line" title={p.mergedValues.length ? `Merged with ${p.mergedValues.join(', ')}` : undefined}>
                <span className="h-7 w-7 shrink-0 rounded-md border border-line-strong" style={{ backgroundColor: p.value }} aria-hidden />
                <span className="flex min-w-0 flex-col">
                  <span className="font-mono text-xs font-semibold">{p.value}</span>
                  <span className="text-xs text-fg-2">{ROLE_LABEL[p.roleHint]} · {(p.usageWeight * 100).toFixed(1)}%</span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title="Spacing" hint="Padding, margin and gap values in px.">
        {spacing.scale.length === 0 ? (
          <None>No spacing values found.</None>
        ) : (
          <>
            <p className="text-sm text-fg-2" data-testid="spacing-base">
              {spacing.base !== null ? `${spacing.base}px base` : 'No consistent base'} · {(spacing.coverage * 100).toFixed(0)}% of values fit
            </p>
            <ul className="flex flex-wrap gap-2">
              {spacing.scale.map((s) => (
                <li key={s} className="inline-flex min-h-8 items-center gap-2 rounded-lg border border-line bg-surface px-2.5 py-1 font-mono text-sm">
                  <span>{s}</span>
                  <span className="inline-block h-1.5 rounded-sm bg-accent" style={{ width: Math.max(4, Math.round((s / maxSpacing) * 32)) }} aria-hidden />
                </li>
              ))}
            </ul>
          </>
        )}
      </Section>

      <Section title="Type scale">
        <p className="text-sm text-fg-2" data-testid="type-ratio">
          {typeScale.ratio !== null ? `Modular ratio ≈ ${typeScale.ratio} (R² ${typeScale.fit})` : 'No consistent ratio'}
        </p>
        {typeScale.steps.length > 0 && (
          <div className="overflow-hidden rounded-lg border border-line">
            <table className="w-full text-left text-xs">
              <thead className="bg-surface text-fg-2">
                <tr><th className="px-3 py-1.5 font-semibold">Size</th><th className="px-3 py-1.5 font-semibold">Weight</th><th className="px-3 py-1.5 font-semibold">Line height</th><th className="px-3 py-1.5 font-semibold">Uses</th></tr>
              </thead>
              <tbody>
                {typeScale.steps.slice(0, 12).map((s) => (
                  <tr key={`${s.fontSize}-${s.fontWeight}-${s.lineHeight}`} className="border-t border-line">
                    <td className="px-3 py-1 font-mono">{s.fontSize}px</td><td className="px-3 py-1 font-mono">{s.fontWeight}</td>
                    <td className="px-3 py-1 font-mono">{s.lineHeight}px</td><td className="px-3 py-1">{s.count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      <div className="grid gap-4 sm:grid-cols-2">
        <Section title="Font families">
          {fontFamilies.length === 0 ? <None>None found.</None> : (
            <ul className="space-y-0.5 text-sm">{fontFamilies.map((f) => <li key={f.family}>{f.family} <span className="text-fg-3">× {f.count}</span></li>)}</ul>
          )}
        </Section>
        <Section title="Radii">
          {radii.length === 0 ? <None>None found.</None> : (
            <ul className="space-y-0.5 text-sm">{radii.slice(0, 8).map((r) => <li key={r.value}><span className="font-mono">{r.value}px</span> <span className="text-fg-3">× {r.count}</span></li>)}</ul>
          )}
        </Section>
      </div>

      <p className="text-xs italic text-fg-3">Inferred from the rendered page. These are suggestions, never enforced.</p>
    </div>
  );
}
