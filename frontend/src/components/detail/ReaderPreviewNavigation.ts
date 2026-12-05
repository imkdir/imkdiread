import { createContext } from "react";

/** Physical-page seek only; never a reading-progress mutation. */
export const ReaderPreviewNavigation = createContext<{
  viewerKey: string;
  seek: (associationId: string, page: number) => void;
} | null>(null);
