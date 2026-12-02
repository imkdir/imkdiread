import { OpenBookPages } from "./OpenBookPages";

function IssueBook({ missingPages }: { missingPages: boolean }) {
  return (
    <>
      <ellipse cx="56" cy="93" rx="43" ry="5" fill="#0e1017" fillOpacity=".32" />
      {!missingPages && (
        <path d="M6 94h101" stroke="#bba28a" strokeOpacity=".36" strokeWidth="1.4" strokeLinecap="round" />
      )}
      <OpenBookPages />
      <path d="M33 75h3m43-1h3" stroke="#e4a397" strokeWidth="3" strokeLinecap="round" />
      {missingPages ? (
        <>
          <path className="inbox-artwork__raised-brow" d="M39 62q5-3 10-1"
            stroke="#17171b" strokeWidth="2.2" strokeLinecap="round" />
          <g className="inbox-artwork__upward-glance" fill="#17171b">
            <circle cx="45.4" cy="67.2" r="2.55" />
            <circle cx="72.4" cy="66.2" r="2.55" />
          </g>
          <ellipse className="inbox-artwork__gasp" cx="57" cy="79" rx="3.6" ry="4.6" fill="#17171b" />
        </>
      ) : (
        <>
          <path d="M39 63q5-3 10-1m17 0q5-3 10-1" stroke="#17171b" strokeWidth="2.2" strokeLinecap="round" />
          <g className="inbox-artwork__listening-eyes" fill="#17171b">
            <circle cx="44" cy="69" r="2.65" />
            <circle cx="71" cy="68" r="2.65" />
          </g>
          <path d="M52 79q5 4 10-1" stroke="#17171b" strokeWidth="2" strokeLinecap="round" />
          <g stroke="#17171b" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
            <path d="M34 88q-9 5-15 5-4 0-3-4l4-12q1-3 4-4l3-7m-5 8 2-8" />
            <path d="M80 88q10 5 16 5 4 0 3-4l-4-12q-1-3-4-4l-3-7m5 8-2-8" />
          </g>
        </>
      )}
    </>
  );
}

function MessageEnvelope() {
  return (
    <g className="inbox-artwork__envelope" stroke="#9d7e6b" strokeWidth="2.6" strokeLinejoin="round">
      <rect x="14" y="38" width="84" height="53" rx="7" fill="#b8947f" />
      <path className="inbox-artwork__open-flap" d="M14 42h84L61 68q-5 4-10 0Z" fill="#dfcbb8" />
      <g className="inbox-artwork__paper">
        <rect x="29" y="48" width="54" height="31" rx="3" fill="#fffbef" strokeWidth="1.7" />
        <path d="M36 56h34m-34 6h23" stroke="#b7a69b" strokeWidth="1.5" strokeLinecap="round" />
      </g>
      <path d="M14 42l37 26q5 4 10 0l37-26v42a7 7 0 0 1-7 7H21a7 7 0 0 1-7-7Z"
        fill="#e6d7c3" />
      <path d="m17 87 26-24m52 24L69 63" strokeWidth="1.9" strokeLinecap="round" />
      <path className="inbox-artwork__closed-flap" d="M21 38h70q5 0 7 4L61 68q-5 4-10 0L14 42q2-4 7-4Z"
        fill="#f3e6d2" />
    </g>
  );
}

export function InboxArtwork({ kind }: { kind: "message" | "empty" | "missing-pages" | "other-issue" }) {
  return (
    <svg viewBox="0 0 112 112" fill="none" aria-hidden="true" className={`inbox-artwork inbox-artwork--${kind}`}>
      {kind !== "message" && <circle cx="56" cy="56" r="45" fill="#f5c9a9" fillOpacity=".09" />}
      {kind === "message" ? (
        <MessageEnvelope />
      ) : kind === "empty" ? (
        <>
          <ellipse cx="56" cy="91" rx="33" ry="5" fill="#0e1017" fillOpacity=".32" />
          <path className="inbox-artwork__sparkles" d="M20 23l2 5 5 2-5 2-2 5-2-5-5-2 5-2m66-16 2 5 5 2-5 2-2 5-2-5-5-2 5-2" fill="#ffe6a9" />
          <g className="inbox-artwork__float">
            <path d="M29 58l9-19h36l9 19" fill="#a9d6c3" stroke="#314354" strokeWidth="2.5" strokeLinejoin="round" />
            <path d="M24 58h21l4 7h14l4-7h21v16c0 6-5 11-11 11H35c-6 0-11-5-11-11Z"
              fill="#c8eddb" stroke="#314354" strokeWidth="2.5" strokeLinejoin="round" />
            <path d="M43 74h.1m26 0h.1m-18 1q5 6 10 0" stroke="#314354" strokeWidth="2.6" strokeLinecap="round" />
            <path d="M36 77h3m34 0h3" stroke="#e798af" strokeWidth="2.5" strokeLinecap="round" />
            <path d="m49 32 6 6 11-13" stroke="#ffe6a9" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
          </g>
        </>
      ) : (
        <IssueBook key={kind} missingPages={kind === "missing-pages"} />
      )}
    </svg>
  );
}
