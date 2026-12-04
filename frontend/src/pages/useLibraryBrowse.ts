import { useEffect, useState } from "react";
import type { ExploreResponse, Work } from "../types";
import { request } from "../utils/APIClient";
import { getApiErrorMessage, readJsonSafe } from "../utils/apiResponse";

type Section = "showcase" | "catalogue";

interface BrowseResult {
  userId: string | undefined;
  key: string;
  works: Work[];
  error?: string;
}

export function useLibraryBrowse(section: Section | null, userId: string | undefined) {
  const [revision, setRevision] = useState(0);
  const [results, setResults] = useState<Partial<Record<Section, BrowseResult>>>({});
  const key = JSON.stringify([section, userId, revision]);
  const cached = section ? results[section] : undefined;
  const current = cached?.userId === userId ? cached : undefined;
  const ready = current?.key === key;

  useEffect(() => {
    const invalidate = () => setRevision((value) => value + 1);
    window.addEventListener("plato-reading-progress-saved", invalidate);
    return () => window.removeEventListener("plato-reading-progress-saved", invalidate);
  }, []);

  useEffect(() => {
    if (!section || ready) return;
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
        ];
        setResults((previous) => ({ ...previous, [currentSection]: { userId, key, works } }));
      } catch (cause) {
        if (!controller.signal.aborted) {
          const error = cause instanceof Error ? cause.message : "Could not load books.";
          setResults((previous) => {
            const last = previous[currentSection];
            return {
              ...previous,
              [currentSection]: { userId, key, error, works: last?.userId === userId ? last?.works ?? [] : [] },
            };
          });
        }
      }
    }

    void loadBooks(section);
    return () => controller.abort();
  }, [section, userId, key, ready]);

  return {
    works: current?.works ?? [],
    error: ready ? current.error : undefined,
    pending: !!section && !ready,
    version: current?.key,
    refresh: () => setRevision((value) => value + 1),
    updateShelf(workId: string, shelved: boolean) {
      if (!section) return;
      setResults((previous) => {
        const last = previous[section];
        if (!last || last.key !== current?.key) return previous;
        return {
          ...previous,
          [section]: { ...last, works: last.works.map((work) => work.id === workId ? { ...work, shelved } : work) },
        };
      });
    },
  };
}
