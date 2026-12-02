import { useState } from "react";
import { usePersonalImage } from "../hooks/usePersonalImage";

export function PdfCover({ source, className, fallback, eager = false }: { source?: string | File; className?: string; fallback?: string; eager?: boolean }) {
  const url = usePersonalImage(source);
  const [failed, setFailed] = useState<string>();
  if (url && failed !== url) {
    return <img className={className} src={url} alt="" loading={eager ? "eager" : "lazy"} decoding="async" onError={() => setFailed(url)} />;
  }
  if (fallback) return <img className={className} src={fallback} alt="" loading="lazy" />;
  return (
    <svg className={className} viewBox="0 0 72 96" role="img" aria-label="PDF">
      <rect x="1" y="1" width="70" height="94" rx="12" fill="#29354b" />
      <path d="M18 19h24l13 13v40a6 6 0 0 1-6 6H18a6 6 0 0 1-6-6V25a6 6 0 0 1 6-6Z" fill="#bfc7fa" />
      <path d="M42 19v9a4 4 0 0 0 4 4h9Z" fill="#7785d5" />
      <circle cx="25" cy="44" r="2.5" fill="#243149" /><circle cx="43" cy="44" r="2.5" fill="#243149" />
      <path d="M31 47q3 4 6 0" fill="none" stroke="#243149" strokeWidth="1.6" strokeLinecap="round" />
      <path d="M18 49h4m24 0h4" stroke="#e783a4" strokeWidth="2.7" strokeLinecap="round" />
      <rect x="18" y="56" width="31" height="15" rx="5" fill="#424d8e" />
      <text x="33.5" y="67" textAnchor="middle" fill="white" fontWeight="700" fontFamily="system-ui" fontSize="9">PDF</text>
    </svg>
  );
}
