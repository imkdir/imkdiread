import { requireAccountScope, isCurrentAccountScope, type AccountScope } from "./accountScope";
import { MutationRejectedError } from "./mutationLifecycle";

export type CheckpointFailure = "rejected" | "unacknowledged" | "publication";

// Attempt-local evidence, not a durable receipt or a retry ledger. Domain owners
// retain acknowledged identities/revisions and any replayable request tokens.
export class MutationCheckpoints {
  private readonly acknowledged: string[] = [];
  private failure?: { stage: string; kind: CheckpointFailure };
  private readonly scope: AccountScope;
  constructor(scope: AccountScope) { this.scope = scope; }

  get requiresReview() { return this.failure?.kind === "unacknowledged" || this.failure?.kind === "publication"; }

  async stage<T>(label: string, execute: () => Promise<T>, adopt: (value: T) => void, invalidate?: () => void): Promise<T> {
    requireAccountScope(this.scope);
    try {
      let value: T;
      try {
        value = await execute();
      } catch (error) {
        this.failure = { stage: label, kind: error instanceof MutationRejectedError ? "rejected" : "unacknowledged" };
        throw error;
      }
      // Record acknowledgement before local adoption or a dependent write.
      this.acknowledged.push(label);
      try {
        requireAccountScope(this.scope);
        adopt(value);
      } catch (error) {
        this.failure = { stage: label, kind: "publication" };
        throw error;
      }
      return value;
    } finally {
      if (this.failure?.kind !== "rejected" && isCurrentAccountScope(this.scope)) {
        try { invalidate?.(); } catch (error) {
          // Preserve an earlier failure; otherwise report acknowledged publication failure.
          if (!this.failure) { this.failure = { stage: label, kind: "publication" }; throw error; }
        }
      }
    }
  }

  issue(error: unknown, fallback: string): string {
    const message = error instanceof Error ? error.message : fallback;
    const saved = this.acknowledged.length ? ` Acknowledged: ${this.acknowledged.join(", ")}.` : "";
    if (this.failure?.kind === "unacknowledged") return `${message}${saved} The outcome of ${this.failure.stage} could not be confirmed. Review the saved state before retrying.`;
    if (this.failure?.kind === "publication") return `${message}${saved} The acknowledged change could not be applied locally. Reopen the resource before retrying.`;
    return message + saved;
  }
}
