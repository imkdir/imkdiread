import { requireAccountScope, isCurrentAccountScope, type AccountScope } from "./accountScope";
import { MutationRejectedError } from "./mutationLifecycle";

export type SavedState<T> = { status: "saved"; value: T } | { status: "unchanged" | "conflict" };
export type ReviewSavedState = () => Promise<SavedState<unknown>["status"]>;

export type CheckpointFailure = "rejected" | "unacknowledged" | "publication";

// Attempt-local evidence, not a durable receipt or a retry ledger. Domain owners
// retain acknowledged identities/revisions and any replayable request tokens.
export class MutationCheckpoints {
  private readonly acknowledged: string[] = [];
  private failure?: { stage: string; kind: CheckpointFailure; replaySafe?: boolean };
  private readonly scope: AccountScope;
  reviewSavedState?: ReviewSavedState;
  constructor(scope: AccountScope) { this.scope = scope; }

  get requiresReview() { return (this.failure?.kind === "unacknowledged" && !this.failure.replaySafe) || this.failure?.kind === "publication"; }

  async stage<T>(label: string, execute: () => Promise<T>, adopt: (value: T) => void, invalidate?: () => void, options?: { replaySafe?: true; readSavedState?: () => Promise<SavedState<NoInfer<T>>> }): Promise<T> {
    requireAccountScope(this.scope);
    const review = options?.readSavedState;
    const reviewSavedState: ReviewSavedState | undefined = review && (async () => {
      requireAccountScope(this.scope);
      const result = await review();
      requireAccountScope(this.scope);
      if (result.status === "saved") {
        adopt(result.value);
        invalidate?.();
      }
      return result.status;
    });
    let value: T;
    try {
      value = await execute();
    } catch (error) {
      this.failure = { stage: label, kind: error instanceof MutationRejectedError ? "rejected" : "unacknowledged", replaySafe: options?.replaySafe };
      if (this.requiresReview) this.reviewSavedState = reviewSavedState;
      if (this.failure.kind !== "rejected" && isCurrentAccountScope(this.scope)) {
        try { invalidate?.(); } catch { /* Preserve the execution failure. */ }
      }
      throw error;
    }
    // Record acknowledgement before local adoption or a dependent write.
    this.acknowledged.push(label);
    try {
      requireAccountScope(this.scope);
      adopt(value);
    } catch (error) {
      this.failure = { stage: label, kind: "publication" };
      this.reviewSavedState = reviewSavedState;
      if (isCurrentAccountScope(this.scope)) {
        try { invalidate?.(); } catch { /* Preserve the adoption failure. */ }
      }
      throw error;
    }
    if (isCurrentAccountScope(this.scope)) {
      try { invalidate?.(); } catch (error) {
        this.failure = { stage: label, kind: "publication" };
        this.reviewSavedState = reviewSavedState;
        throw error;
      }
    }
    return value;
  }

  issue(error: unknown, fallback: string): string {
    const message = error instanceof Error ? error.message : fallback;
    const saved = this.acknowledged.length ? ` Acknowledged: ${this.acknowledged.join(", ")}.` : "";
    if (this.failure?.kind === "unacknowledged" && this.failure.replaySafe) return `${message}${saved} Your draft is still here. Try Save again.`;
    if (this.failure?.kind === "unacknowledged") return `${message}${saved} The outcome of ${this.failure.stage} could not be confirmed. Review the saved state before retrying.`;
    if (this.failure?.kind === "publication" && this.reviewSavedState) return `${message}${saved} Check the saved changes without leaving this draft.`;
    if (this.failure?.kind === "publication") return `${message}${saved} The acknowledged change could not be applied locally. Reopen the resource before retrying.`;
    return message + saved;
  }
}
