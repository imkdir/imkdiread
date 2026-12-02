import type { ReactNode } from "react";

const artwork = {
  progress: (
    <>
      <path d="M48 32c-9-7-21-10-30-7v46c11-2 22 1 30 7 8-6 19-9 30-7V25c-9-3-21 0-30 7Z" fill="#a9e9d4" />
      <path d="M48 32v46M57 35v16l5-3 5 3V31" fill="#ffc981" />
      <path d="M29 42h10m-10 9h7m21 7h10" opacity=".36" />
      <path d="M33 62h.1m30 0h.1M44 64q4 6 8 0" />
      <path d="M26 65h3m37 0h3" stroke="#e38a9c" />
    </>
  ),
  vocabulary: (
    <>
      <rect x="18" y="37" width="34" height="35" rx="7" fill="#ffcaa3" transform="rotate(-11 35 55)" />
      <rect x="42" y="24" width="36" height="39" rx="8" fill="#abc8ff" transform="rotate(9 60 43)" />
      <path d="m26 59 7-15 7 15m-11-5h8m21-20c-7 0-7 11 0 11 3 0 6-2 6-5m-6-6 6-2m0 0v15" />
      <path d="M52 53h.1m17-1h.1m-11 2q3 4 6-1" />
    </>
  ),
  want: (
    <>
      <path d="M48 73 24 52c-13-13-3-28 10-27 6 0 11 3 14 8 3-5 8-8 14-8 13-1 23 14 10 27Z" fill="#f2a8c0" />
      <path d="M37 47h.1m22 0h.1m-15 3q4 6 8 0" />
      <path d="M29 51h4m30 0h4" stroke="#d87699" />
      <path d="m68 65 5 5 9-11" stroke="#a9e9d4" strokeWidth="4" />
    </>
  ),
  conversation: (
    <>
      <rect x="22" y="33" width="52" height="37" rx="14" fill="#c8bbf6" />
      <path d="M46 33V25m-6-3a6 6 0 1 0 12 0 6 6 0 1 0-12 0Z" fill="#ffe29a" />
      <path d="M22 48h-5v10h5m52-10h5v10h-5" fill="#a9e9d4" />
      <path d="M37 48h.1m22 0h.1m-15 5q4 6 8 0" />
      <path d="M29 54h4m30 0h4" stroke="#e892b1" />
    </>
  ),
  quotes: (
    <>
      <path d="M31 25h35c8 0 14 6 14 14v15c0 8-6 14-14 14H51L34 78v-10h-3c-8 0-14-6-14-14V39c0-8 6-14 14-14Z" fill="#f6b9d4" />
      <path d="M41 41q-7 3-7 10h7v-5h-4m20-5q-7 3-7 10h7v-5h-4M41 59q7 5 14 0" />
    </>
  ),
  export: (
    <>
      <path d="M18 36v30c0 5 4 9 9 9h42c5 0 9-4 9-9V41c0-5-4-9-9-9H47l-6-6H27c-5 0-9 4-9 10Z" fill="#ffd28d" />
      <path d="M48 43v17m-6-6 6 6 6-6M30 55h.1m36 0h.1" />
      <path d="M24 60h4m40 0h4" stroke="#e48c9e" />
    </>
  ),
} satisfies Record<string, ReactNode>;

export type SignupBenefit = keyof typeof artwork;

export function SignupIllustration({ benefit }: { benefit: SignupBenefit }) {
  return (
    <svg className="signup-illustration" viewBox="0 0 96 96" fill="none" aria-hidden="true">
      <circle cx="48" cy="48" r="39" fill="#d8e6ff" fillOpacity=".10" />
      <ellipse cx="48" cy="81" rx="23" ry="4" fill="#0e1017" fillOpacity=".28" />
      <g className="signup-illustration__art" stroke="#2a3342" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
        {artwork[benefit]}
      </g>
      <g className="signup-illustration__sparkles" fill="#fff0ba">
        <path d="M16 15q1 5 6 6-5 1-6 6-1-5-6-6 5-1 6-6Zm66 20q1 4 5 5-4 1-5 5-1-4-5-5 4-1 5-5Z" />
        <circle cx="77" cy="16" r="2" />
        <circle cx="11" cy="62" r="1.6" />
      </g>
    </svg>
  );
}
