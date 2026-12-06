// The hover and keyboard-focus check (PLAN §8.7b/c) as seen from the panel.
import { analyzeStates } from '../../../analyzers/interaction-states';
import type { StateTarget } from '../../../types/states';
import { createProbeStore } from './probe-store';

export const statesStore = createProbeStore({
  request: (tabId, targets: StateTarget[]) => ({ kind: 'cdp/probe-states', tabId, targets }),
  resultOf: (m) => (m.kind === 'cdp/states' ? m.result : null),
  analyze: analyzeStates,
  nothingToDo: (targets) => (targets.length === 0 ? 'There are no buttons, inputs or selects in the scan to try. Scan the page first.' : null),
  messages: {
    permission: 'The debugger permission was not given, so hover and keyboard focus cannot be tried.',
    noAnswer: 'The browser did not answer when asked to try the elements.',
    failed: 'The elements could not be tried.',
  },
});
export type StatesStore = typeof statesStore;
