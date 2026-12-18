import type { RequestOptions } from "../utils/APIClient";

// Save still needs a bound for a dead connection, but the ordinary read
// deadline is too short for an acknowledged Work Info write.
export function workInfoWrite(options: RequestOptions): RequestOptions {
  return { timeoutMs: 120_000, ...options };
}
