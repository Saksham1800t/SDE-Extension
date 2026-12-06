// Screen sizes for the multi-viewport audit (PLAN §8.7). Shared by the panel and the service worker.

export interface ViewportPreset {
  id: string;
  label: string;
  width: number;
  height: number;
  deviceScaleFactor: number;
  /** Mobile emulation: a touch screen and the mobile layout viewport. */
  mobile: boolean;
}

export const VIEWPORT_PRESETS: readonly ViewportPreset[] = [
  { id: 'mobile', label: 'Mobile 375×812', width: 375, height: 812, deviceScaleFactor: 3, mobile: true },
  { id: 'tablet', label: 'Tablet 768×1024', width: 768, height: 1024, deviceScaleFactor: 2, mobile: false },
  { id: 'desktop', label: 'Desktop 1440×900', width: 1440, height: 900, deviceScaleFactor: 1, mobile: false },
];

export const MIN_VIEWPORT = 200;
export const MAX_VIEWPORT = 4000;

export type ColorScheme = 'light' | 'dark';
export const COLOR_SCHEMES: readonly ColorScheme[] = ['light', 'dark'];

/** Why a debugger-based feature did not run. */
export type CdpFailure = 'conflict' | 'permission' | 'error';

export type CdpState = 'applied' | 'released' | 'detached' | 'failed';
