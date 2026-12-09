// Session identity is not account identity: reauthentication retires the old
// session even when the persistent account ID stays the same.
export type AccountScope = Readonly<{
  generation: number;
  accountId: string | undefined;
  token: string | null;
  signal: AbortSignal;
}>;

let generation = 0;
let current: { scope: AccountScope; controller: AbortController } | undefined;

function storedIdentity(): { accountId: string | undefined; token: string | null } {
  try {
    const token = localStorage.getItem("token");
    const user = JSON.parse(localStorage.getItem("user") ?? "null");
    if (token && typeof user?.id === "string") return { accountId: user.id, token };
  } catch { /* An unavailable or malformed session grants no authority. */ }
  return { accountId: undefined, token: null };
}

// Reconcile synchronously, including the interval before a cross-tab storage
// event has reached React. Publish the new owner before notifying old leases.
export function captureAccountScope(): AccountScope {
  const identity = storedIdentity();
  if (current && current.scope.accountId === identity.accountId && current.scope.token === identity.token) return current.scope;
  const previous = current;
  const controller = new AbortController();
  const scope: AccountScope = Object.freeze({ ...identity, generation: ++generation, signal: controller.signal });
  current = { scope, controller };
  previous?.controller.abort(new DOMException("Account session changed.", "AbortError"));
  return scope;
}

export function isCurrentAccountScope(scope: AccountScope): boolean {
  return captureAccountScope() === scope && !scope.signal.aborted;
}

export function requireAccountScope(scope: AccountScope): void {
  if (!isCurrentAccountScope(scope)) throw new DOMException("Account session changed.", "AbortError");
}

// A presentation can cancel its own work without retiring the account.
// Account retirement cancels the child immediately; normal cleanup unlinks it.
export function createAccountController(scope: AccountScope): AbortController {
  const controller = new AbortController();
  const retire = () => controller.abort(scope.signal.reason);
  if (!isCurrentAccountScope(scope)) retire();
  else {
    scope.signal.addEventListener("abort", retire, { once: true });
    controller.signal.addEventListener("abort", () => scope.signal.removeEventListener("abort", retire), { once: true });
  }
  return controller;
}
