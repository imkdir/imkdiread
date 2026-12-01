import { AppIcon } from "./AppIcon";
import type { ThinkingLevel } from "../services/quoteConversationService";
import "./ConversationTools.css";

import type { ReusablePrompt } from "../utils/conversationPrompts";

export type ComposerMenu = "prompts" | "thinking" | null;

const levelLabels: Record<ThinkingLevel, string> = {
  minimal: "Minimal", low: "Low", medium: "Medium", high: "High", xhigh: "Extra high",
};

const gauge: Record<ThinkingLevel, number> = { minimal: 16, low: 34, medium: 54, high: 77, xhigh: 100 };

function ThinkingGauge({ level }: { level: ThinkingLevel }) {
  const progress = gauge[level];
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M5 19a9 9 0 1 1 14 0" pathLength="100" stroke="currentColor" strokeOpacity=".26" strokeWidth="2" strokeLinecap="round" />
      <path d="M5 19a9 9 0 1 1 14 0" pathLength="100" stroke="var(--qc-gauge, #39c9b6)" strokeWidth="2" strokeLinecap="round" strokeDasharray={`${progress} 100`} />
      <g transform={`rotate(${-135 + progress * 2.7} 12 13)`} stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
        <path d="M12 13V8.5" />
        <circle cx="12" cy="13" r="2.2" fill="var(--qc-composer-bg)" />
      </g>
    </svg>
  );
}

export function ConversationTools({
  disabled, menu, setMenu, prompts, onInsert, levels, thinking, onThinkingChange,
}: {
  disabled: boolean;
  menu: ComposerMenu;
  setMenu: (menu: ComposerMenu) => void;
  prompts: ReusablePrompt[];
  onInsert: (prompt: string) => void;
  levels: ThinkingLevel[];
  thinking: ThinkingLevel;
  onThinkingChange: (thinking: ThinkingLevel) => void;
}) {
  function insert(prompt: string) {
    onInsert(prompt);
    setMenu(null);
  }

  return (
    <div className="quote-chat__toolbox" onClick={(event) => event.stopPropagation()} onKeyDown={(event) => {
      if (event.key === "Escape" && menu) {
        event.stopPropagation();
        setMenu(null);
      }
    }}>
      <div className="quote-chat__inline-menu">
        <button type="button" className="quote-chat__composer-select quote-chat__composer-select--icon"
          aria-label="Conversation tools" title="Conversation tools" aria-expanded={menu === "prompts"}
          onClick={() => setMenu(menu === "prompts" ? null : "prompts")} disabled={disabled}>
          <AppIcon name="tools" size={18} />
        </button>
        {menu === "prompts" && (
          <div className="quote-chat__inline-dropdown conversation-prompt-browser" role="region" aria-label="Saved prompts">
            {!prompts.length && <p>No saved prompts yet.</p>}
            {prompts.map(({ title, prompt }) => (
              <button type="button" key={prompt} className="conversation-prompt-browser__item"
                onClick={() => insert(prompt)}>
                <strong>{title}</strong>
                <span>{prompt}</span>
              </button>
            ))}
            <button type="button" className="quote-chat__inline-item" onClick={() => insert(
              "Review our conversation for reusable reading tasks. Suggest prompts with short titles that capture the instructions and constraints for future passages.",
            )}>Find reusable prompts</button>
          </div>
        )}
      </div>
      <div className="quote-chat__inline-menu">
        <button type="button" className="quote-chat__composer-select quote-chat__composer-select--icon"
          aria-label={`Thinking level: ${levelLabels[thinking]}`} title={`Thinking: ${levelLabels[thinking]}`}
          aria-expanded={menu === "thinking"} disabled={disabled || !levels.length}
          onClick={() => setMenu(menu === "thinking" ? null : "thinking")}>
          <ThinkingGauge level={thinking} />
        </button>
        {menu === "thinking" && (
          <div className="quote-chat__inline-dropdown" role="group" aria-label="Thinking levels">
            {levels.map((level) => (
              <button type="button" key={level} className="quote-chat__inline-item"
                aria-pressed={level === thinking} onClick={() => { onThinkingChange(level); setMenu(null); }}>
                <span className="quote-chat__inline-item-content"><ThinkingGauge level={level} />{levelLabels[level]}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
