import { isCurrentAccountScope, requireAccountScope, type AccountScope } from "./accountScope";

// Only an endpoint contract that guarantees non-commit may assert rejection.
// Network, timeout, malformed acknowledgement and generic server errors cannot.
export class MutationRejectedError extends Error {
  constructor(message: string) { super(message); this.name = "MutationRejectedError"; }
}

export type MutationPlan<P, T> = {
  onAdmitted?: () => void;
  // Preparation must not perform durable writes.
  prepare: (signal: AbortSignal) => P | Promise<P>;
  // Return only after validating the domain acknowledgement. One write stage.
  execute: (prepared: P, signal: AbortSignal) => Promise<T>;
  // Account-owned projection publication, not presentation navigation.
  reconcile: (value: T) => void;
  // Dependent projections may also be stale after an unacknowledged attempt.
  invalidateDependents?: () => void;
};

type AdmittedOutcome<T> =
  | { kind: "not-executed"; error: unknown }
  | { kind: "rejected"; error: MutationRejectedError }
  | { kind: "unacknowledged"; error: unknown }
  | { kind: "acknowledged"; value: T; publication: "published" | "retired" | "failed" };
export type MutationOutcome<T> =
  | { kind: "not-admitted"; reason: "busy" | "retired" }
  | (AdmittedOutcome<T> & { revalidationFailed: boolean });

// The resource lease is the admission gate. Do not introduce a second lock.
// Execution belongs to the account, not the initiating presentation.
export async function runMutation<P, T>(scope: AccountScope, acquire: () => (() => void) | undefined, plan: MutationPlan<P, T>): Promise<MutationOutcome<T>> {
  if (!isCurrentAccountScope(scope)) return { kind: "not-admitted", reason: "retired" };
  const release = acquire();
  if (!release) return { kind: "not-admitted", reason: isCurrentAccountScope(scope) ? "busy" : "retired" };
  let revalidationFailed = false;
  async function attempt(): Promise<AdmittedOutcome<T>> {
    let prepared: P;
    try {
      plan.onAdmitted?.();
      requireAccountScope(scope);
      prepared = await plan.prepare(scope.signal);
      requireAccountScope(scope);
    } catch (error) {
      return { kind: "not-executed", error };
    }
    let value: T;
    try {
      value = await plan.execute(prepared, scope.signal);
    } catch (error) {
      return error instanceof MutationRejectedError ? { kind: "rejected", error } : { kind: "unacknowledged", error };
    }
    if (!isCurrentAccountScope(scope)) return { kind: "acknowledged", value, publication: "retired" };
    try {
      plan.reconcile(value);
      return { kind: "acknowledged", value, publication: "published" };
    } catch {
      // A local publication failure must never relabel an acknowledged write.
      return { kind: "acknowledged", value, publication: "failed" };
    }
  }
  let outcome: AdmittedOutcome<T>;
  try {
    outcome = await attempt();
    if ((outcome.kind === "acknowledged" || outcome.kind === "unacknowledged") && isCurrentAccountScope(scope)) {
      try { plan.invalidateDependents?.(); } catch { revalidationFailed = true; }
    }
  } finally {
    // Revalidate even if the initiator disappeared or the write is uncertain.
    try { release(); } catch { revalidationFailed = true; }
  }
  return { ...outcome, revalidationFailed };
}

// Preserve endpoint details, but do not invite blind retry after uncertain commit.
export function mutationIssue<T>(outcome: MutationOutcome<T>, fallback: string): string | undefined {
  if (outcome.kind === "not-admitted") return outcome.reason === "busy" ? "Another change is in progress. Try again." : undefined;
  if (outcome.kind === "acknowledged") {
    return outcome.publication === "failed" || outcome.revalidationFailed
      ? "The change was acknowledged, but its display could not be refreshed. Refresh to review the saved state."
      : undefined;
  }
  const message = outcome.error instanceof Error ? outcome.error.message : fallback;
  return outcome.kind === "unacknowledged" ? `${message} The outcome could not be confirmed. Refresh and review the saved state before retrying.` : message;
}
