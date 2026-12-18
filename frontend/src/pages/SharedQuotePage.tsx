import { useEffect, useState } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import "./SharedQuotePage.css";

type SharedExcerpt = { excerpt: string; title: string; attribution: string };
type ShareResult = { key: string; value?: SharedExcerpt };

function excerptEndpoint(kind: "short" | "long", id: string | undefined, search: string) {
  if (!id) return;
  if (kind === "short") {
    return /^[A-Za-z0-9_-]{22}$/.test(id) ? `/api/share/q/${id}/excerpt` : undefined;
  }
  if (!/^[1-9]\d*$/.test(id)) return;
  const query = new URLSearchParams(search);
  const shares = query.getAll("share");
  if (shares.length !== 1 || !/^[A-Za-z0-9_-]{43}$/.test(shares[0])) return;
  const params = new URLSearchParams({ share: shares[0] });
  for (const key of ["preview", "style"]) {
    for (const value of query.getAll(key)) params.append(key, value);
  }
  return `/api/quote-share/${id}/excerpt?${params}`;
}

export function SharedQuotePage({ kind }: { kind: "short" | "long" }) {
  const { token, quoteId } = useParams();
  const { search } = useLocation();
  const endpoint = excerptEndpoint(kind, kind === "short" ? token : quoteId, search);
  const [result, setResult] = useState<ShareResult>();

  useEffect(() => {
    if (!endpoint) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch(endpoint, {
          signal: controller.signal, cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer", redirect: "error",
        });
        if (!response.ok) throw new Error("Share unavailable");
        const value = await response.json();
        if (!value || !["excerpt", "title", "attribution"].every(key => typeof value[key] === "string")) {
          throw new Error("Invalid excerpt");
        }
        if (!controller.signal.aborted) setResult({ key: endpoint, value });
      } catch {
        if (!controller.signal.aborted) setResult({ key: endpoint });
      }
    })();
    return () => controller.abort();
  }, [endpoint]);

  const current = result?.key === endpoint ? result : undefined;
  return (
    <main className="shared-quote-page">
      <section aria-label="Shared quote" className="shared-quote-card">
        {current?.value ? (
          <figure>
            <blockquote>{current.value.excerpt}</blockquote>
            <figcaption>
              <cite>{current.value.title}</cite>
              {current.value.attribution && <span>{current.value.attribution}</span>}
            </figcaption>
          </figure>
        ) : !endpoint || current ? (
          <p role="alert">This quote link is no longer available.</p>
        ) : <p role="status">Loading shared quote…</p>}
        <Link to="/" className="shared-quote-home" referrerPolicy="no-referrer">Plato</Link>
      </section>
    </main>
  );
}
