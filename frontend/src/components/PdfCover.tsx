import { useState } from "react";
import { usePersonalImage } from "../hooks/usePersonalImage";
import "./PdfCover.css";

export function PdfCover({ source, className, fallback, eager = false, deferFallback = false, fallbackActive = true }: { source?: string | File; className?: string; fallback?: string; eager?: boolean; deferFallback?: boolean; fallbackActive?: boolean }) {
  const url = usePersonalImage(source);
  const privateFallback = fallback !== source && fallback?.startsWith("/api/") ? fallback : undefined;
  const loadedFallback = usePersonalImage(privateFallback);
  const fallbackUrl = fallback === source ? undefined : privateFallback ? loadedFallback : fallback;
  const [failed, setFailed] = useState<string[]>([]);
  const selected = [url, fallbackUrl].find(candidate => candidate && !failed.includes(candidate));
  if (selected) {
    return <img className={className} src={selected} alt="" loading={eager ? "eager" : "lazy"} decoding="async" onError={() => setFailed(previous => [...previous, selected])} />;
  }
  return <PdfArtwork className={className} deferred={deferFallback} active={fallbackActive} />;
}

const wing = "M30 46C23 45 17 40 10 34c-4 7 1 15 7 18l-5-1c0 5 6 9 12 9l-5 2c3 4 8 4 12 1Z";

export function PdfArtwork({ className, variant = "cover", deferred = false, active = true }: {
  className?: string;
  variant?: "cover" | "angel";
  deferred?: boolean;
  active?: boolean;
}) {
  const angel = variant === "angel";
  return (
    <svg className={[className, deferred ? active ? "pdf-artwork--deferred" : "pdf-artwork--waiting" : undefined].filter(Boolean).join(" ") || undefined} viewBox={angel ? "0 0 96 88" : "0 0 72 96"}
      role={angel ? undefined : "img"} aria-label={angel ? undefined : "PDF"} aria-hidden={angel || undefined}>
      {angel && (
        <>
          <ellipse cx="48" cy="11" rx="11" ry="4" fill="none" stroke="#f3d27e" strokeWidth="3" />
          <g fill="#eff4ff" stroke="#94a5d6" strokeWidth="1.6" strokeLinejoin="round">
            <path d={wing} />
            <path d={wing}
              transform="translate(96 0) scale(-1 1)" />
          </g>
        </>
      )}
      <g transform={angel ? "translate(14.5 2)" : undefined}>
        <path d="M18 19h24l13 13v40a6 6 0 0 1-6 6H18a6 6 0 0 1-6-6V25a6 6 0 0 1 6-6Z" fill="#bfc7fa" />
        <path d="M42 19v9a4 4 0 0 0 4 4h9Z" fill="#7785d5" />
        <circle cx="25" cy="44" r="2.5" fill="#243149" /><circle cx="43" cy="44" r="2.5" fill="#243149" />
        <path d="M31 47q3 4 6 0" fill="none" stroke="#243149" strokeWidth="1.6" strokeLinecap="round" />
        <path d="M18 49h4m24 0h4" stroke="#e783a4" strokeWidth="2.7" strokeLinecap="round" />
        <rect x="18" y="56" width="31" height="15" rx="5" fill="#424d8e" />
        <text x="33.5" y="67" textAnchor="middle" fill="white" fontWeight="700" fontFamily="system-ui" fontSize="9">PDF</text>
      </g>
    </svg>
  );
}
