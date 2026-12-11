import { useState } from "react";
import { ReaderPreviewCache } from "../services/readerPreviewCache";

/** Retain completed previews for exactly one work/account lifetime. */
export function useReaderPreviewCache(workId: string, userId: string | undefined) {
  const [owner, setOwner] = useState(() => ({ workId, userId, cache: new ReaderPreviewCache() }));
  if (owner.workId !== workId || owner.userId !== userId) {
    const next = { workId, userId, cache: new ReaderPreviewCache() };
    setOwner(next);
    return next.cache;
  }
  return owner.cache;
}
