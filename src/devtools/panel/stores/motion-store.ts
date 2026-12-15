// The reduced-motion check (PLAN §8.7b) as seen from the panel.
import { analyzeMotion } from '../../../analyzers/motion';
import { createProbeStore } from './probe-store';

export const motionStore = createProbeStore({
  request: (tabId) => ({ kind: 'cdp/probe-motion', tabId }),
  resultOf: (m) => (m.kind === 'cdp/motion' ? m.result : null),
  analyze: analyzeMotion,
  nothingToDo: () => null,
  messages: {
    permission: 'The debugger permission was not given, so reduced motion cannot be tried.',
    noAnswer: 'The browser did not answer when asked to try reduced motion.',
    failed: 'Reduced motion could not be tried.',
  },
});
