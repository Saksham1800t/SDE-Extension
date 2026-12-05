// Which draft prompt, if any, is waiting for review. One store per view.
import type { DraftPayload } from '../utils/prompt-builder';

export interface ReviewState {
  draft: DraftPayload | null;
}

export function createReviewStore() {
  let state: ReviewState = { draft: null };
  const listeners = new Set<() => void>();
  const set = (draft: DraftPayload | null) => {
    state = { draft };
    listeners.forEach((l) => l());
  };
  return {
    getState: (): ReviewState => state,
    subscribe(l: () => void): () => void {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    /** Opens the review screen. Nothing is copied or sent by this. */
    open(draft: DraftPayload): void {
      if (draft.itemCount > 0) set(draft);
    },
    close(): void {
      set(null);
    },
  };
}

export type ReviewStore = ReturnType<typeof createReviewStore>;
export const reviewStore: ReviewStore = createReviewStore();
