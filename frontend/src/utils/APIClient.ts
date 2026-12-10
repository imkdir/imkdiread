import { captureAccountScope, requireAccountScope } from "../application/accountScope";

const apiBaseUrl = (import.meta.env.VITE_API_BASE_URL || "").replace(
  /\/+$/,
  "",
);

export const DEFAULT_REQUEST_TIMEOUT_MS = 10_000;
export const AUTH_LOGOUT_EVENT = "auth:logout-required";

export interface RequestOptions extends RequestInit {
  timeoutMs?: number;
}

export const resolveApiUrl = (url: string) => {
  if (!apiBaseUrl || /^https?:\/\//.test(url) || url.startsWith("//")) {
    return url;
  }

  return url.startsWith("/") ? `${apiBaseUrl}${url}` : `${apiBaseUrl}/${url}`;
};

const shouldForceLogout = async (response: Response) => {
  if (response.status === 401) {
    return true;
  }

  if (response.status !== 403) {
    return false;
  }

  try {
    const data = (await response.clone().json()) as { error?: string };
    return data?.error === "Invalid or expired token.";
  } catch {
    return false;
  }
};

const createTimeoutError = () => {
  const error = new Error("Request timed out.");
  error.name = "TimeoutError";
  return error;
};

const createRequestSignal = (
  timeoutMs: number,
  signal: AbortSignal | null | undefined,
  accountSignal: AbortSignal,
  retainAccount = false,
) => {
  const shouldTimeout = Number.isFinite(timeoutMs) && timeoutMs > 0;

  if (!shouldTimeout && !retainAccount && !signal) {
    return {
      signal: accountSignal,
      cleanup: () => {},
      didTimeout: () => false,
      timeoutError: null as Error | null,
    };
  }

  const controller = new AbortController();
  const timeoutError = shouldTimeout ? createTimeoutError() : null;
  let didTimeout = false;
  let timeoutId: ReturnType<typeof setTimeout> | undefined;

  const forwardAbort = () => controller.abort(signal?.reason);
  const retire = () => controller.abort(accountSignal.reason);

  if (shouldTimeout) {
    timeoutId = globalThis.setTimeout(() => {
      didTimeout = true;
      if (!controller.signal.aborted) {
        controller.abort(timeoutError ?? undefined);
      }
    }, timeoutMs);
  }

  if (signal) {
    if (signal.aborted) {
      forwardAbort();
    } else {
      signal.addEventListener("abort", forwardAbort, { once: true });
    }
  }

  if (accountSignal.aborted) retire();
  else accountSignal.addEventListener("abort", retire, { once: true });

  return {
    signal: controller.signal,
    cleanup: () => {
      accountSignal.removeEventListener("abort", retire);
      if (timeoutId !== undefined) {
        clearTimeout(timeoutId);
      }
      if (signal) {
        signal.removeEventListener("abort", forwardAbort);
      }
    },
    didTimeout: () => didTimeout,
    timeoutError,
  };
};

const notifyForcedLogout = () => {
  window.dispatchEvent(new CustomEvent(AUTH_LOGOUT_EVENT));
};

export const request = async (url: string, options: RequestOptions = {}) => {
  const {
    timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
    signal,
    ...fetchOptions
  } = options;

  const account = captureAccountScope();
  const { token } = account;
  const headers = new Headers(fetchOptions.headers || {});
  const isFormData =
    typeof FormData !== "undefined" && fetchOptions.body instanceof FormData;
  const requestSignal = createRequestSignal(timeoutMs, signal, account.signal);

  if (token && !headers.has("Authorization")) {
    headers.set("Authorization", `Bearer ${token}`);
  }

  if (
    !isFormData &&
    fetchOptions.body !== undefined &&
    !headers.has("Content-Type")
  ) {
    headers.set("Content-Type", "application/json");
  }

  let response: Response;
  try {
    response = await fetch(resolveApiUrl(url), {
      ...fetchOptions,
      headers,
      signal: requestSignal.signal,
    });
  } catch (error) {
    if (requestSignal.didTimeout()) {
      throw requestSignal.timeoutError;
    }
    throw error;
  } finally {
    requestSignal.cleanup();
  }

  requireAccountScope(account);
  const forceLogout = await shouldForceLogout(response);
  requireAccountScope(account);
  if (forceLogout && !signal?.aborted) {
    console.warn("Session expired or unauthorized.");
    notifyForcedLogout();
  }

  return response;
};

// Own the request until its consumer has finished reading the response body.
// The ordinary request() contract remains available for streaming callers.
export async function requestBody<T>(url: string, options: RequestOptions, consume: (response: Response) => Promise<T>): Promise<T> {
  const { timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS, signal, ...rest } = options;
  const account = captureAccountScope();
  const scope = createRequestSignal(timeoutMs, signal, account.signal, true);
  try {
    const response = await request(url, { ...rest, timeoutMs: 0, signal: scope.signal });
    requireAccountScope(account);
    scope.signal?.throwIfAborted();
    const result = await consume(response);
    requireAccountScope(account);
    scope.signal?.throwIfAborted();
    return result;
  } catch (error) {
    if (scope.didTimeout()) throw scope.timeoutError;
    throw error;
  } finally {
    scope.cleanup();
  }
}
