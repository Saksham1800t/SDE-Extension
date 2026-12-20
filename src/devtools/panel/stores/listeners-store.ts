// The key-handler check (PLAN §8.6) as seen from the panel.
import { analyzeListeners } from '../../../analyzers/listeners';
import { createProbeStore } from './probe-store';

export const listenersStore = createProbeStore({
  request: (tabId) => ({ kind: 'cdp/probe-listeners', tabId }),
  resultOf: (m) => (m.kind === 'cdp/listeners' ? m.result : null),
  analyze: analyzeListeners,
  nothingToDo: () => null,
  messages: {
    permission: 'The debugger permission was not given, so key handlers cannot be looked at.',
    noAnswer: 'The browser did not answer when asked for the key handlers.',
    failed: 'Key handlers could not be looked at.',
  },
});
