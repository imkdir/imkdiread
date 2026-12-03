import { useEffect, useId, useRef } from "react";
import type { ThinkingLevel } from "../services/quoteConversationService";
import "./ConversationTools.css";

const levelLabels: Record<ThinkingLevel, string> = {
  minimal: "Minimal", low: "Low", medium: "Medium", high: "High", xhigh: "Extra high",
};

const gauge: Record<ThinkingLevel, number> = { minimal: 16, low: 34, medium: 54, high: 77, xhigh: 100 };

function ThinkingGauge({ level }: { level: ThinkingLevel }) {
  const progress = gauge[level];
  return (
    <svg width="22" height="22" viewBox="1.5 1.5 21 21" fill="none" aria-hidden="true">
      <path d="M5 19a9 9 0 1 1 14 0" pathLength="100" stroke="currentColor" strokeOpacity=".26" strokeWidth="2" strokeLinecap="round" />
      <path d="M5 19a9 9 0 1 1 14 0" pathLength="100" stroke="var(--qc-gauge, #39c9b6)" strokeWidth="2" strokeLinecap="round" strokeDasharray={`${progress} 100`} />
      <g transform={`rotate(${-135 + progress * 2.7} 12 13)`} stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
        <path d="M12 13V8.5" />
        <circle cx="12" cy="13" r="2.2" fill="var(--thinking-face, var(--qc-composer-bg))" />
      </g>
    </svg>
  );
}

export function ConversationTools({
  disabled, expanded, onExpandedChange, levels, thinking, onThinkingChange,
}: {
  disabled: boolean;
  expanded: boolean;
  onExpandedChange: (expanded: boolean) => void;
  levels: ThinkingLevel[];
  thinking: ThinkingLevel;
  onThinkingChange: (thinking: ThinkingLevel) => void;
}) {
  const rangeId = useId();
  const toggle = useRef<HTMLButtonElement>(null);
  const closeTimer = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(closeTimer.current), [expanded]);
  const lastIndex = Math.max(0, levels.length - 1);
  const activeIndex = Math.max(0, levels.indexOf(thinking));
  const unavailable = disabled || !levels.length;

  return (
    <div className="quote-chat__toolbox" onClick={(event) => event.stopPropagation()} onKeyDown={(event) => {
      if (event.key === "Escape" && expanded) {
        event.stopPropagation();
        onExpandedChange(false);
        toggle.current?.focus();
      }
    }}>
      <div className="conversation-thinking" data-expanded={expanded}
        onPointerEnter={() => window.clearTimeout(closeTimer.current)}
        onPointerLeave={(event) => {
          if (!expanded || event.pointerType === "touch") return;
          window.clearTimeout(closeTimer.current);
          closeTimer.current = window.setTimeout(() => onExpandedChange(false), 500);
        }}>
        <button ref={toggle} type="button" className="quote-chat__composer-select quote-chat__composer-select--icon"
          aria-label={`Thinking level: ${levelLabels[thinking]}`} title={`Thinking: ${levelLabels[thinking]}`}
          aria-expanded={expanded} aria-controls={rangeId} disabled={unavailable}
          onClick={() => onExpandedChange(!expanded)}>
          <ThinkingGauge level={thinking} />
        </button>
        <div className="conversation-thinking__slider" aria-hidden={!expanded}>
          <div className="conversation-thinking__slider-inner">
            <div className="conversation-thinking__checkpoints" aria-hidden="true">
              {levels.map((level, index) => (
                <span key={level} style={{ insetInlineStart: (lastIndex ? index / lastIndex : 0) * 100 + "%" }} />
              ))}
            </div>
            <input id={rangeId} type="range" min={0} max={lastIndex} step={1} value={activeIndex}
              aria-label="Thinking level" aria-valuetext={levelLabels[thinking]}
              disabled={!expanded || unavailable || !lastIndex}
              onChange={(event) => {
                const level = levels[event.currentTarget.valueAsNumber];
                if (level) onThinkingChange(level);
              }} />
          </div>
        </div>
      </div>
    </div>
  );
}
