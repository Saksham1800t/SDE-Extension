// The keyboard walk (PLAN §8.6) as seen from the panel.
import { analyzeWalk } from '../../../analyzers/keyboard-walk';
import { createProbeStore } from './probe-store';

export const keyboardStore = createProbeStore({
  request: (tabId) => ({ kind: 'cdp/walk-keyboard', tabId }),
  resultOf: (m) => (m.kind === 'cdp/keyboard' ? m.result : null),
  analyze: analyzeWalk,
  nothingToDo: () => null,
  messages: {
    permission: 'The debugger permission was not given, so the keyboard cannot be tried.',
    noAnswer: 'The browser did not answer when asked to press Tab through the page.',
    failed: 'The keyboard could not be tried.',
  },
});
