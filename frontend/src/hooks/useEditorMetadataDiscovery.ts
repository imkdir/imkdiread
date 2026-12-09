import { useLayoutEffect, useState } from "react";
import type { AccountScope } from "../application/accountScope";
import { QueryLifecycle } from "../application/queryLifecycle";
import type { MetadataCandidate, MetadataLookup } from "../application/catalogueRecords";
import type { CoverCandidate } from "../components/detail/BookCoverGrid";
import { personalAPI } from "../services/personalCatalogue";

type Lookup = { title: string; author: string; isbn?: string };
// Explicit draft discovery; no dependency invalidation or automatic background refresh.
export function useEditorMetadataDiscovery(scope: AccountScope, workId: string, active: boolean, includeCatalogue: boolean) {
  const [lookup, setLookup] = useState<Lookup>();
  const [openLibraryCovers, setOpenLibraryCovers] = useState<CoverCandidate[]>([]);
  const [openLibraryTags, setOpenLibraryTags] = useState<string[]>([]);
  const [googleMatches, setGoogleMatches] = useState<MetadataCandidate[]>([]);
  const [lookupStatus, setLookupStatus] = useState("");
  useLayoutEffect(() => {
    if (!active || !lookup) return;
    const owner = new QueryLifecycle<MetadataLookup>({
      scope, key: JSON.stringify([workId, lookup]),
      retrieve: signal => {
        const query = new URLSearchParams({ title: lookup.title, author: lookup.author });
        if (lookup.isbn) query.set("isbn", lookup.isbn);
        return personalAPI<MetadataLookup>("/api/personal-catalogue/lookup?" + query, { signal, timeoutMs: 28_000 });
      },
      publish: result => {
        const matches = result.matches.filter(({ reference }) => reference.provider === "open-library" || (includeCatalogue && reference.provider === "catalogue"));
        const covers = matches.flatMap((match): CoverCandidate[] => {
          const { work, coverUrl, coverUrls, reference } = match;
          const urls = (coverUrls?.length ? coverUrls : [coverUrl]).filter(Boolean);
          const provider = reference.provider === "catalogue" ? "Catalogue" : "Open Library";
          if (!urls.length && reference.provider === "catalogue") return [{ id: `catalogue:${reference.id}:metadata`, source: "", label: `${provider} · ${work.title}`, match }];
          return urls.map((url, index) => ({ id: url, source: url, label: `${provider} · ${work.title}${index ? ` (${index + 1})` : ""}`, match }));
        });
        const google = result.matches.filter(({ reference }) => reference.provider === "google-books");
        setOpenLibraryCovers(covers);
        setOpenLibraryTags([...new Set(matches.flatMap(match => match.work.tags).filter(Boolean))]);
        setGoogleMatches(google);
        setLookupStatus((includeCatalogue ? matches.length : covers.length) || google.length ? "" : result.unavailable.length ? "Online search unavailable." : "No matches found.");
      },
      publishError: () => setLookupStatus("Couldn’t search online."),
      onSettled: () => setLookup(undefined),
    });
    void owner.load();
    return () => owner.cancel();
  }, [scope, workId, active, includeCatalogue, lookup]);
  return { openLibraryCovers, openLibraryTags, googleMatches, setGoogleMatches, lookupStatus, searchingOnline: Boolean(lookup),
    searchOnline: (next: Lookup) => { setLookupStatus(""); setLookup(next); } };
}
