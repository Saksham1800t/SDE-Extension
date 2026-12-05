// PLAN §6.1, §8.1, §8.2
export type PaletteRole = 'surface' | 'text' | 'accent' | 'border' | 'unknown';

export interface DiscoveredPatterns {
  isSuggestionOnly: true;
  palette: Array<{ value: string; roleHint: PaletteRole; usageWeight: number; mergedValues: string[] }>;
  spacing: { base: number | null; coverage: number; scale: number[] }; // px
  typeScale: {
    ratio: number | null;
    fit: number; // R²
    steps: Array<{ fontSize: number; fontWeight: number; lineHeight: number; count: number }>;
  };
  fontFamilies: Array<{ family: string; count: number }>;
  radii: Array<{ value: number; count: number }>;
  variants: Record<'button' | 'input' | 'card' | 'badge', number>;
}

export type ProvenanceSource = 'cdp-matched' | 'stylesheet-index' | 'value-match' | 'unknown';

export interface TokenProvenance {
  elementId: string;
  property: 'color' | 'background-color' | 'border-color' | 'padding' | 'gap' | 'border-radius' | 'font-size';
  source: ProvenanceSource;
  usesVar: boolean | null; // null when unknowable
  varName?: string;
  literal?: string;
}

/** User-adopted token set (v0.2). */
export interface TokenSet {
  colors: Record<string, string>;
  spacing: Record<string, number>;
  radii: Record<string, number>;
  fontSizes: Record<string, number>;
}
