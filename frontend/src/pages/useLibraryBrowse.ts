import { useEffect, useState } from "react";
import type { ExploreResponse, Work } from "../types";
import { request } from "../utils/APIClient";
import { getApiErrorMessage, readJsonSafe } from "../utils/apiResponse";

type Section = "showcase" | "catalogue";

interface BrowseResult {
  section: Section;
  userId: string | undefined;
  key: string;
  works: Work[];
  error?: string;
}

export function useLibraryBrowse(section: Section | null, userId: string | undefined) {
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<BrowseResult>();
  const key = JSON.stringify([section, userId, revision]);
  const current = result?.section === section && result.userId === userId ? result : undefined;

  useEffect(() => {
    if (!section) return;
    const controller = new AbortController();

    async function loadBooks(currentSection: Section) {
      try {
        const response = await request("/api/explore?section=" + currentSection, { signal: controller.signal });
        const payload = await readJsonSafe<Partial<ExploreResponse> & { error?: string }>(response);
        if (controller.signal.aborted) return;
        if (!response.ok || !payload) {
          throw new Error(getApiErrorMessage(payload, "Could not load books."));
        }
        const works = currentSection === "showcase" ? payload.showcase ?? [] : [
          ...(payload.catalogue?.with_cover ?? []),
          ...(payload.catalogue?.without_cover ?? []),
        ].sort((left, right) => (left.title || left.id).localeCompare(right.title || right.id));
        setResult({ section: currentSection, userId, key, works });
      } catch (cause) {
        if (!controller.signal.aborted) {
          const error = cause instanceof Error ? cause.message : "Could not load books.";
          setResult((previous) => ({
            section: currentSection, userId, key, error,
            works: previous?.section === currentSection && previous.userId === userId ? previous.works : [],
          }));
        }
      }
    }

    void loadBooks(section);
    return () => controller.abort();
  }, [section, userId, key]);

  return {
    works: current?.works ?? [],
    error: current?.key === key ? current.error : undefined,
    pending: !!section && current?.key !== key,
    version: current?.key,
    refresh: () => setRevision((value) => value + 1),
    updateShelf(workId: string, shelved: boolean) {
      setResult((previous) => previous?.key === current?.key && previous ? {
        ...previous,
        works: previous.works.map((work) => work.id === workId ? { ...work, shelved } : work),
      } : previous);
    },
  };
}
