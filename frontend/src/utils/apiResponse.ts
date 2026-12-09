import { MutationRejectedError } from "../application/mutationLifecycle";

export async function readJsonSafe<T>(response: Response): Promise<T | null> {
  try {
    return (await response.json()) as T;
  } catch {
    return null;
  }
}

export function getApiErrorMessage(
  payload: unknown,
  fallback: string,
): string {
  if (!payload || typeof payload !== "object") {
    return fallback;
  }

  const maybeError = "error" in payload ? payload.error : null;
  if (typeof maybeError === "string" && maybeError.trim()) {
    return maybeError;
  }

  const maybeMessage = "message" in payload ? payload.message : null;
  if (typeof maybeMessage === "string" && maybeMessage.trim()) {
    return maybeMessage;
  }

  return fallback;
}


// Callers opt in only to statuses audited against their particular endpoint.
// A malformed response or an unlisted status is not negative commit evidence.
export function mutationResponseError(response: Response, payload: unknown, fallback: string, rejectionStatuses: readonly number[] = []): Error {
  const message = getApiErrorMessage(payload, fallback);
  const explicitError = payload !== null && typeof payload === "object" && "error" in payload && typeof payload.error === "string" && Boolean(payload.error.trim());
  return !response.ok && explicitError && rejectionStatuses.includes(response.status)
    ? new MutationRejectedError(message) : new Error(message);
}
