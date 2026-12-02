import { OpenBookPages } from "./OpenBookPages";
import "./LoginBookCameo.css";

export type LoginBookScene = "walk" | "horse";

export function LoginBookCameo({ scene }: { scene: LoginBookScene }) {
  return (
    <div className="guest-inbox__cameo-runway" data-scene={scene} aria-hidden="true">
      {scene === "walk" ? (
        <>
          <WalkingScenery />
          <WalkingBook />
        </>
      ) : (
        <>
          <WoodenHorse ridden />
          <WoodenHorse />
        </>
      )}
    </div>
  );
}

function WalkingScenery() {
  return (
    <svg className="guest-inbox__cameo-scenery" viewBox="0 -19 120 135" fill="none">
      <ellipse cx="60" cy="104" rx="42" ry="3" fill="#101014" fillOpacity=".48" />
      <g stroke="#acafb6" strokeLinecap="round">
        <g className="guest-inbox__wind">
          <path d="M8 44c14-5 25 4 40 3 10-1 15-6 12-11-2-3-7-3-9 0" strokeWidth="1.35" />
          <path d="M18 51c8-1 14 2 23 1m-26-3-5 1" strokeWidth="1" />
        </g>
        <g className="guest-inbox__wind guest-inbox__wind--low">
          <path d="M50 80c13 1 24-3 34-1 9 2 16 1 19-4 2-4-2-6-6-5" strokeWidth="1.3" />
          <path d="M59 87c13-3 27 3 39-1m-51 1 6 1" strokeWidth="1" />
        </g>
      </g>
      <g className="guest-inbox__scenery-tree" transform="translate(0 -37) scale(1 1.36)"
        stroke="#a89983" strokeLinecap="round" strokeLinejoin="round">
        <path d="M51 103c7-8 8-21 8-32 0-14 5-24 11-31M59 79c-4-13-11-23-20-30M61 61c10-2 18-7 23-14"
          strokeWidth="2.8" />
        <path d="M57 70c-1-8-1-18 2-27M44 54l-5-17M47 57l-12-3M72 56l7-14M59 43q-4-8-2-16l-3-8M70 40q4-7 5-15l-1-7M79 42q7-8 10-19M74 32l7-6M39 49q-6-7-7-17M57 29l-9-8M60 101l7 1"
          strokeWidth="1.55" />
      </g>
      <g className="guest-inbox__scenery-shoe" transform="translate(42 54) scale(.48)"
        stroke="#493931" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
        <path d="M75 98l3-10 5 4 3-3 4 8 4-1 2 3 5 1q3 1 2 4l-11 1-3-2-3 2-11-1q-2-2 0-6Z"
          fill="#a6816a" />
        <path d="M75 102l7 1 5-2 4 2 9-1m-20-8-1 4m12 0 2 1m4 1 3 1" />
        <path d="m83 94 4 1m-3 1 5 1m-3-2c-8 1-5 11-12 10-3 0-4-2-7-1m20-8c4 1 3 6 8 8 4 2 8 0 12 1"
          stroke="#ccb6a6" strokeWidth="1.35" />
      </g>
    </svg>
  );
}

function WalkingBook() {
  return (
    <svg className="guest-inbox__cameo" viewBox="0 0 120 116" fill="none" aria-hidden="true">
      <ellipse cx="57" cy="105" rx="33" ry="3" fill="#0e1017" fillOpacity=".4" />
      <g stroke="#b6a49b" strokeWidth="2.5" strokeLinecap="round">
        <path className="guest-inbox__cameo-foot" d="M42 80q-1 11 0 20 1 4 8 3" />
        <path className="guest-inbox__cameo-foot guest-inbox__cameo-foot--far" d="M71 80q2 11 0 20 1 4 8 2" />
      </g>
      <g className="guest-inbox__cameo-bob">
        <g transform="translate(0 -11)">
          <g className="guest-inbox__cameo-pose">
            <OpenBookPages />
            <g transform="translate(34 23) rotate(-9 12 13)" strokeLinejoin="round">
              <path d="M5 13c0-6.5 2.7-10 7.5-10s7.5 3.5 7.5 10Z" fill="#5a4e59" stroke="#332c35" strokeWidth="1.3" />
              <path d="M7.5 10c.3-2.4 1.5-4 3.5-4.6" stroke="#84727b" strokeWidth="1.1" strokeLinecap="round" />
              <path d="M5.5 11.3c4.5 1 9.5 1 14 0l.5 2.6H5Z" fill="#b98b76" />
              <path d="M1.5 12.8c2.7 1 6 1.4 11 1.4s8.3-.4 11-1.4c-.6 3.4-5.7 5.1-11 5.1s-10.4-1.7-11-5.1Z"
                fill="#493d49" stroke="#332c35" strokeWidth="1.3" />
            </g>
            <g className="guest-inbox__cameo-face">
              <path d="M39 62q4-3 8-2m21 0q4-2 8 0" stroke="#17171b" strokeWidth="1.8" strokeLinecap="round" />
              <circle cx="44" cy="67" r="2.5" fill="#17171b" />
              <circle cx="72" cy="66" r="2.5" fill="#17171b" />
              <path d="M52 75q5 4 10-1" stroke="#17171b" strokeWidth="2" strokeLinecap="round" />
              <path d="M34 73h3m42-1h3" stroke="#e4a397" strokeWidth="2.5" strokeLinecap="round" />
            </g>
            <path d="M92 72q13 0 9 11-3 7-13 3" stroke="var(--cameo-skin)" strokeWidth="2.4" strokeLinecap="round" />
            <path d="M24 72q-13 1-9 11 3 7 13 3" stroke="var(--cameo-skin)" strokeWidth="2.4" strokeLinecap="round" />
          </g>
        </g>
      </g>
    </svg>
  );
}

function WoodenHorse({ ridden = false }: { ridden?: boolean }) {
  return (
    <svg className={ridden ? "guest-inbox__cameo-horse" : "guest-inbox__cameo-rocker"} viewBox="0 0 160 133" fill="none">
      {!ridden && <ellipse cx="80" cy="128" rx="53" ry="3" fill="#101014" fillOpacity=".48" />}
      <g className={ridden ? "guest-inbox__horse-canter" : "guest-inbox__horse-rock"}>
        {!ridden && <path d="M28 112q51 29 104 0" stroke="#a47755" strokeWidth="5" strokeLinecap="round" />}
        <path d="M42 77C32 71 26 76 20 89c-3 5-6 6-10 5 7 7 15 5 22-2l12-9" fill="#785547" />
        <g stroke="#664b42" strokeWidth="7" strokeLinecap="round" strokeLinejoin="round">
          <path className="guest-inbox__horse-leg guest-inbox__horse-leg--back" d={ridden ? "M48 88l-3 13 9 13" : "M51 88l5 14-2 20"} />
          <path className="guest-inbox__horse-leg guest-inbox__horse-leg--front" d={ridden ? "M100 86l4 15 11 13" : "M105 86l1 16 4 20"} />
        </g>
        <path d="M35 78c7-9 24-10 43-6 12 2 18 0 24-5l10-19 8-7 2 10 15 5 12 12-5 7-16-2-10-5-9 19c-7 8-18 13-35 13H61c-15 0-23-7-26-22Z"
          fill="#c39261" stroke="#785344" strokeWidth="2.5" strokeLinejoin="round" />
        <path d="M112 48c-7 6-12 15-13 23l7-3c3-8 7-15 12-20l-2-7Z" fill="#785344" />
        <path d="M42 81c12-7 29-4 39-1m-35 7c8-3 17-2 23-1m54-23 8 3m5 3 6 2"
          stroke="#8f634c" strokeWidth="1.5" strokeLinecap="round" />
        <circle cx="128" cy="59" r="1.8" fill="#2d2324" />
        <g stroke="#c39261" strokeWidth="7" strokeLinecap="round" strokeLinejoin="round">
          <path className="guest-inbox__horse-leg guest-inbox__horse-leg--front" d={ridden ? "M51 91l1 11-9 14" : "M51 91l2 11-8 17"} />
          <path className="guest-inbox__horse-leg guest-inbox__horse-leg--back" d={ridden ? "M100 89l-2 13-6 14" : "M100 89l-2 13 3 23"} />
        </g>
        <circle cx="51" cy="91" r="2.4" fill="#785344" />
        <circle cx="100" cy="89" r="2.4" fill="#785344" />
        <path d="M58 72h27l-3 12H62Z" fill="#8b5b56" />
        {ridden && (
          <g transform="translate(36 12) scale(.61)">
            <OpenBookPages />
            <path className="guest-inbox__blindfold-tie" d="M33 65q-11-2-17 2t-13-1m27 1Q20 70 15 79"
              stroke="#5b4659" strokeWidth="4" strokeLinecap="round" />
            <path d="M30 59q15 3 27 3t32-5l3 10q-31 9-64 3Z" fill="#5b4659" />
            <path d="M53 78q5 4 10-1" stroke="#17171b" strokeWidth="2" strokeLinecap="round" />
            <path d="M91 72q10 1 15 8" stroke="var(--cameo-skin)" strokeWidth="3" strokeLinecap="round" />
          </g>
        )}
        <path d="M102 63q11 11 27 6" stroke="#785344" strokeWidth="1.6" strokeLinecap="round" />
      </g>
    </svg>
  );
}
