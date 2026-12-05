import { useEffect, useState } from "react";
import { Link, Navigate, useParams } from "react-router-dom";

export function ShortSharePage({ kind }: { kind: "q" | "w" }) {
  const { token } = useParams();
  const key = `${kind}/${token ?? ""}`;
  const [result, setResult] = useState<{ key: string; target?: string }>();
  useEffect(() => {
    if (!token || !/^[A-Za-z0-9_-]{22}$/.test(token)) return;
    const controller = new AbortController();
    // Public same-origin resolver: never send account credentials to the capability endpoint.
    void (async () => {
      try {
        const response = await fetch(`/api/share/${kind}/${token}`, { signal: controller.signal, credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store" });
        if (!response.ok) throw new Error("Share unavailable");
        const data = await response.json();
        const valid = kind === "q" ? /^\/quote\/[1-9]\d*$/.test(data.target) : /^\/work\/[^/?#]+$/.test(data.target);
        if (typeof data.target !== "string" || !valid) throw new Error("Invalid share target");
        if (!controller.signal.aborted) setResult({ key, target: data.target });
      } catch { if (!controller.signal.aborted) setResult({ key }); }
    })();
    return () => controller.abort();
  }, [kind, token, key]);
  if (!token || !/^[A-Za-z0-9_-]{22}$/.test(token) || (result?.key === key && !result.target)) {
    return <main className="detail-reader-error"><p role="alert">Share link unavailable.</p><Link to="/">Home</Link></main>;
  }
  return result?.key === key && result.target ? <Navigate to={result.target} replace /> : null;
}
