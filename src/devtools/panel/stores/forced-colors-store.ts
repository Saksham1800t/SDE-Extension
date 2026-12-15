// The forced-colors check (PLAN §8.7b) as seen from the panel.
import { analyzeForcedColors } from '../../../analyzers/forced-colors';
import { createProbeStore } from './probe-store';

export const forcedColorsStore = createProbeStore({
  request: (tabId) => ({ kind: 'cdp/probe-forced-colors', tabId }),
  resultOf: (m) => (m.kind === 'cdp/forced-colors' ? m.result : null),
  analyze: analyzeForcedColors,
  nothingToDo: () => null,
  messages: {
    permission: 'The debugger permission was not given, so forced colors cannot be tried.',
    noAnswer: 'The browser did not answer when asked to try forced colors.',
    failed: 'Forced colors could not be tried.',
  },
});
