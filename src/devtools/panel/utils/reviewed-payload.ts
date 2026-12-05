// The review gate for everything that leaves the panel (RULES.md rule 4, PLAN §11.2).
//
// A ReviewedPayload exists only because a person looked at the exact bytes in PayloadReviewModal.
// Three independent layers keep it that way:
//   1. Types: the brand below is a unique symbol that is not exported, so a payload cannot be written
//      as an object literal. Forging one needs an `as ReviewedPayload` cast.
//   2. Lint: ESLint forbids importing `mintReviewedPayload` anywhere except PayloadReviewModal.tsx.
//   3. Runtime: every sender calls `assertReviewed`, which accepts only objects minted here, so a
//      cast or a copy of the object is rejected. tests/analyzers/outbound-guard.test.ts also scans the
//      source for any other way to mint a payload or to reach the clipboard or the network.

declare const brand: unique symbol;

/** Where a payload is allowed to go. AI providers (v0.4) add their own destinations here. */
export type Destination = 'clipboard';

export interface ReviewedPayload {
  readonly text: string;
  readonly destination: Destination;
  readonly [brand]: true;
}

const minted = new WeakSet<object>();

/** Only PayloadReviewModal may call this. The text must be exactly what the person reviewed. */
export function mintReviewedPayload(text: string, destination: Destination): ReviewedPayload {
  const payload = Object.freeze({ text, destination }) as unknown as ReviewedPayload;
  minted.add(payload);
  return payload;
}

/** Throws unless `value` was produced by mintReviewedPayload. */
export function assertReviewed(value: unknown): asserts value is ReviewedPayload {
  if (typeof value !== 'object' || value === null || !minted.has(value)) {
    throw new Error('Refusing to send: this payload has not been through the review screen.');
  }
}
