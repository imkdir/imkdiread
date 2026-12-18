import { requestBody, type RequestOptions } from "../utils/APIClient";

// Save still needs a bound for a dead connection, but the ordinary read
// deadline is too short for an acknowledged Work Info write.
export function workInfoWrite(options: RequestOptions): RequestOptions {
  return { timeoutMs: 120_000, ...options };
}

// Compare the stored original, not a thumbnail or an external image. Byte
// comparison works on an HTTP LAN as well as in secure browser contexts.
export async function matchesSavedCover(url: string, prepared: Blob, signal: AbortSignal): Promise<boolean> {
  const hosted = /^\/api\/(?:works\/[^\s/?#]+\/cover|work-file-covers\/[a-f0-9]{32})\/[a-f0-9]{64}$/;
  const personal = /^\/api\/personal-catalogue\/(?:file-covers\/[a-f0-9]{32}|works\/[a-f0-9-]{36}\/cover)\?v=[a-f0-9-]+$/;
  if ((!hosted.test(url) && !personal.test(url)) || /%(?:2e|2f|5c)|\\/i.test(url)) {
    throw new Error("The saved cover is not available for comparison.");
  }
  const expected = new Uint8Array(await prepared.arrayBuffer());
  return requestBody(url, { signal, cache: "no-store", redirect: "error" }, async response => {
    if (!response.ok || !response.body || !response.headers.get("content-type")?.startsWith("image/")) {
      throw new Error("Couldn’t read the saved cover.");
    }
    const reader = response.body.getReader();
    let offset = 0;
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) return offset === expected.length;
        if (offset + value.length > expected.length || value.some((byte, index) => byte !== expected[offset + index])) return false;
        offset += value.length;
      }
    } finally {
      void reader.cancel().catch(() => {});
    }
  });
}
