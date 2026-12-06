// Small building blocks shared by the panel views: inline icons (no network, no icon font), button and badge styles.
import type { ReactNode, SVGProps } from 'react';

type IconProps = Omit<SVGProps<SVGSVGElement>, 'children'> & { size?: number };

function Svg({ size = 14, children, ...rest }: IconProps & { children: ReactNode }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...rest}>
      {children}
    </svg>
  );
}

export const RefreshIcon = (p: IconProps) => (
  <Svg {...p}><path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" /><path d="M3 3v5h5" /><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16" /><path d="M16 16h5v5" /></Svg>
);
export const LockIcon = (p: IconProps) => (
  <Svg {...p}><rect x="3" y="11" width="18" height="11" rx="2" /><path d="M7 11V7a5 5 0 0 1 10 0v4" /></Svg>
);
export const EyeIcon = (p: IconProps) => (
  <Svg {...p}><circle cx="12" cy="12" r="3" /><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7z" /></Svg>
);
export const ClipboardIcon = (p: IconProps) => (
  <Svg {...p}><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" /><rect x="8" y="2" width="8" height="4" rx="1" /></Svg>
);
export const InfoIcon = (p: IconProps) => (
  <Svg {...p}><circle cx="12" cy="12" r="10" /><path d="M12 16v-4" /><path d="M12 8h.01" /></Svg>
);
export const AlertIcon = (p: IconProps) => (
  <Svg {...p}><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" /><line x1="12" y1="9" x2="12" y2="13" /><line x1="12" y1="17" x2="12.01" y2="17" /></Svg>
);
export const XCircleIcon = (p: IconProps) => (
  <Svg {...p}><circle cx="12" cy="12" r="10" /><line x1="15" y1="9" x2="9" y2="15" /><line x1="9" y1="9" x2="15" y2="15" /></Svg>
);
export const CheckCircleIcon = (p: IconProps) => (
  <Svg {...p}><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" /><polyline points="22 4 12 14.01 9 11.01" /></Svg>
);
export const ClockIcon = (p: IconProps) => (
  <Svg {...p}><circle cx="12" cy="12" r="10" /><polyline points="12 6 12 12 16 14" /></Svg>
);
export const ShieldIcon = (p: IconProps) => (
  <Svg {...p}><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" /></Svg>
);
export const DeviceIcon = (p: IconProps) => (
  <Svg {...p}><rect x="4" y="2" width="16" height="20" rx="2" /><line x1="12" y1="18" x2="12.01" y2="18" /></Svg>
);
export const SettingsIcon = (p: IconProps) => (
  <Svg {...p}><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h0a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h0a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v0a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" /></Svg>
);
export const ChevronIcon = ({ className = '', ...p }: IconProps) => (
  <Svg {...p} className={`chevron transition-transform duration-200 ${className}`}><polyline points="6 9 12 15 18 9" /></Svg>
);

const BTN = 'inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-lg px-3 text-sm font-semibold transition disabled:cursor-not-allowed disabled:opacity-50';
export const btnPrimary = `${BTN} border border-transparent bg-accent text-accent-fg shadow-[0_2px_8px_var(--accent-glow)] hover:bg-accent-hover active:translate-y-px`;
export const btnSecondary = `${BTN} border border-line-strong bg-surface font-medium text-fg hover:border-accent-line hover:bg-surface-hover active:translate-y-px`;
/** The pressed (on) state of a toggle button such as "Show on page". */
export const btnPressed = `${BTN} border border-accent bg-accent font-medium text-accent-fg hover:bg-accent-hover`;

export type Tone = 'ok' | 'warn' | 'err' | 'accent' | 'neutral';
const TONE: Record<Tone, string> = {
  ok: 'border-ok-line bg-ok-bg text-ok',
  warn: 'border-warn-line bg-warn-bg text-warn',
  err: 'border-err-line bg-err-bg text-err',
  accent: 'border-accent-line bg-accent-soft text-accent-soft-fg',
  neutral: 'border-line-strong bg-panel text-fg-2',
};

export function Badge({ tone = 'neutral', children, className = '' }: { tone?: Tone; children: ReactNode; className?: string }) {
  return <span className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-xs font-semibold ${TONE[tone]} ${className}`}>{children}</span>;
}

/** Score bands: the colour is never the only signal, every band also has a word and an icon where it is shown. */
export function band(score: number): { label: string; tone: 'ok' | 'warn' | 'err'; bar: string; text: string } {
  if (score >= 85) return { label: 'Healthy', tone: 'ok', bar: 'bg-ok-bar', text: 'text-ok' };
  if (score >= 60) return { label: 'Needs work', tone: 'warn', bar: 'bg-warn-bar', text: 'text-warn' };
  return { label: 'Broken', tone: 'err', bar: 'bg-err-bar', text: 'text-err' };
}

export function SectionTitle({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-2">
      <h3 className="text-sm font-bold uppercase tracking-wide text-fg-2">{children}</h3>
      {aside}
    </div>
  );
}

export function StateCard({ icon, tone = 'accent', title, children }: { icon: ReactNode; tone?: 'accent' | 'err' | 'ok'; title: string; children?: ReactNode }) {
  const t = tone === 'err' ? TONE.err : tone === 'ok' ? TONE.ok : TONE.accent;
  return (
    <section className="anim-enter m-auto flex w-full flex-col items-center gap-3 rounded-lg border border-line bg-surface px-5 py-6 text-center">
      <div className={`flex h-10 w-10 items-center justify-center rounded-lg border ${t}`}>{icon}</div>
      <h2 className="text-md font-bold">{title}</h2>
      {children}
    </section>
  );
}
