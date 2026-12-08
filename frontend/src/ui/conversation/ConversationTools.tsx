import { useEffect, useId, useRef, useState } from "react";
import { AppIcon } from "../../components/AppIcon";
import type { ThinkingLevel } from "../../services/quoteConversationService";
import type { ReusablePrompt, SavedPrompt } from "../../utils/conversationPrompts";
import { ConversationMarkdownContent } from "./ConversationMarkdownContent";
import { ConversationMessageEditor } from "./ConversationMessages";

const levelLabels: Record<ThinkingLevel, string> = {
  minimal: "Minimal",
  low: "Low",
  medium: "Medium",
  high: "High",
};

const gauge: Record<ThinkingLevel, number> = {
  minimal: 16,
  low: 34,
  medium: 54,
  high: 77,
};

function ThinkingGauge({ level }: { level: ThinkingLevel }) {
  const progress = gauge[level];
  return (
    <svg width="22" height="22" viewBox="1.5 1.5 21 21" fill="none" aria-hidden="true">
      <path
        d="M5 19a9 9 0 1 1 14 0"
        pathLength="100"
        stroke="currentColor"
        strokeOpacity=".26"
        strokeWidth="2"
        strokeLinecap="round"
      />
      <path
        d="M5 19a9 9 0 1 1 14 0"
        pathLength="100"
        stroke="var(--conv-gauge)"
        strokeWidth="2"
        strokeLinecap="round"
        strokeDasharray={`${progress} 100`}
      />
      <g
        transform={`rotate(${-135 + progress * 2.7} 12 13)`}
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      >
        <path d="M12 13V8.5" />
        <circle cx="12" cy="13" r="2.2" fill="var(--thinking-face, var(--conv-composer-bg))" />
      </g>
    </svg>
  );
}

export function ConversationThinkingControl({
  disabled,
  expanded,
  onExpandedChange,
  levels,
  thinking,
  onThinkingChange,
}: {
  disabled: boolean;
  expanded: boolean;
  onExpandedChange: (expanded: boolean) => void;
  levels: ThinkingLevel[];
  thinking: ThinkingLevel;
  onThinkingChange: (thinking: ThinkingLevel) => void;
}) {
  const rangeId = useId();
  const [hoveredCheckpoint, setHoveredCheckpoint] = useState<number>();
  const toggle = useRef<HTMLButtonElement>(null);
  const closeTimer = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(closeTimer.current), [expanded]);
  const lastIndex = Math.max(0, levels.length - 1);
  const activeIndex = Math.max(0, levels.indexOf(thinking));
  const unavailable = disabled || !levels.length;

  return (
    <div
      className="conv-composer__toolbox"
      onClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        if (event.key === "Escape" && expanded) {
          event.stopPropagation();
          onExpandedChange(false);
          toggle.current?.focus();
        }
      }}
    >
      <div
        className="conv-thinking"
        data-expanded={expanded}
        onPointerEnter={() => window.clearTimeout(closeTimer.current)}
        onPointerLeave={(event) => {
          if (!expanded || event.pointerType === "touch") return;
          window.clearTimeout(closeTimer.current);
          closeTimer.current = window.setTimeout(() => onExpandedChange(false), 500);
        }}
      >
        <button
          ref={toggle}
          type="button"
          className="conv-thinking__trigger"
          aria-label={`Thinking level: ${levelLabels[thinking]}`}
          title={`Thinking: ${levelLabels[thinking]}`}
          aria-expanded={expanded}
          aria-controls={rangeId}
          disabled={unavailable}
          onClick={() => onExpandedChange(!expanded)}
        >
          <ThinkingGauge level={thinking} />
        </button>
        <div className="conv-thinking__slider" aria-hidden={!expanded}>
          <div className="conv-thinking__slider-inner"
            onPointerMove={event => {
              if (event.pointerType === "touch" || unavailable || !expanded) return;
              const dots = event.currentTarget.querySelectorAll(".conv-thinking__checkpoints span");
              const index = Array.from(dots).findIndex(dot => {
                const bounds = dot.getBoundingClientRect();
                return Math.hypot(event.clientX - (bounds.left + bounds.width / 2), event.clientY - (bounds.top + bounds.height / 2)) <= 8;
              });
              setHoveredCheckpoint(index < 0 ? undefined : index);
            }}
            onPointerLeave={() => setHoveredCheckpoint(undefined)}>
            <div className="conv-thinking__checkpoints" aria-hidden="true">
              {levels.map((level, index) => (
                <span
                  key={level}
                  data-hovered={expanded && !unavailable && index === hoveredCheckpoint || undefined}
                  style={{ insetInlineStart: `${(lastIndex ? index / lastIndex : 0) * 100}%` }}
                />
              ))}
            </div>
            <input
              id={rangeId}
              type="range"
              min={0}
              max={lastIndex}
              step={1}
              value={activeIndex}
              aria-label="Thinking level"
              aria-valuetext={levelLabels[thinking]}
              disabled={!expanded || unavailable || !lastIndex}
              onChange={(event) => {
                const level = levels[event.currentTarget.valueAsNumber];
                if (level) onThinkingChange(level);
              }}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

export interface ConversationToolActions {
  add: (tool: ReusablePrompt, sourcePrompt?: string) => Promise<void>;
  remove: (tool: SavedPrompt) => Promise<void>;
  update: (tool: SavedPrompt, draft: ReusablePrompt) => Promise<void>;
}

export function ConversationToolCard({
  text,
  suggestion,
  saved,
  actions,
}: {
  text: string;
  suggestion: ReusablePrompt;
  saved?: SavedPrompt;
  actions?: ConversationToolActions;
}) {
  const tool = saved ?? suggestion;
  const [expanded, setExpanded] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  const [draftBase, setDraftBase] = useState<SavedPrompt | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const titleButton = useRef<HTMLButtonElement>(null);
  const [firstLine, ...promptLines] = draft?.split("\n") ?? [];
  const title = firstLine?.trim() ?? "";
  const prompt = promptLines.join("\n").trim();
  const validDraft =
    title.length > 0 && title.length <= 100 && prompt.length > 0 && prompt.length <= 8000;

  async function perform(action: () => Promise<void>, fallback: string) {
    setPending(true);
    setError("");
    try {
      await action();
      if (draft !== null) {
        setExpanded(true);
        finishEditing();
      }
    } catch (cause) {
      setError(cause instanceof Error && cause.message ? cause.message : fallback);
    } finally {
      setPending(false);
    }
  }

  function finishEditing() {
    setDraft(null);
    setDraftBase(null);
    setError("");
    requestAnimationFrame(() => titleButton.current?.focus());
  }

  function saveDraft() {
    if (!actions || !validDraft) return;
    const edited = { title, prompt, brief: (draftBase ?? suggestion).brief };
    void perform(
      () => (draftBase ? actions.update(draftBase, edited) : actions.add(edited, suggestion.prompt)),
      "Couldn’t save tool.",
    );
  }

  return (
    <article className="conv-msg conv-msg--assistant conv-tool-msg">
      {text && (
        <ConversationMarkdownContent content={text} className="conv-tool-msg__description" />
      )}
      {actions && draft !== null ? (
        <div className="conv-tool-msg__editor">
          <ConversationMessageEditor
            value={draft}
            onChange={setDraft}
            onCancel={finishEditing}
            onSave={saveDraft}
            label="Edit tool"
            saveLabel="Save"
            busy={pending}
            saveDisabled={!validDraft}
          />
        </div>
      ) : (
        <div className="conv-tool-msg__row">
          <div className="conv-tool-card">
            <button
              ref={titleButton}
              type="button"
              className="conv-tool-card__title"
              aria-expanded={expanded}
              title={tool.title}
              onClick={() => setExpanded(!expanded)}
            >
              <AppIcon name="portion-colored" size={22} />
              <strong dir="auto">{tool.title}</strong>
            </button>
            {expanded && (
              <p className="conv-tool-card__prompt" dir="auto">
                {tool.prompt}
              </p>
            )}
          </div>
          {actions && (
            <div className="conv-tool-msg__actions">
              <button
                type="button"
                className="conv-msg__hover-btn"
                disabled={pending}
                aria-label={saved ? "Remove tool" : "Add tool"}
                title={saved ? "Remove" : "Add"}
                onClick={() =>
                  saved
                    ? void perform(() => actions.remove(saved), "Couldn’t remove tool.")
                    : void perform(() => actions.add(suggestion), "Couldn’t add tool.")
                }
              >
                <AppIcon name={saved ? "trash" : "doc-add"} size="var(--conv-message-action-icon-size)" />
              </button>
              <button
                type="button"
                className="conv-msg__hover-btn"
                disabled={pending}
                aria-label="Edit tool"
                title="Edit"
                onClick={() => {
                  setError("");
                  setDraftBase(saved ?? null);
                  setDraft(`${tool.title.replace(/[\r\n]+/g, " ")}\n${tool.prompt}`);
                }}
              >
                <AppIcon name="pencil-square" size="var(--conv-message-action-icon-size)" />
              </button>
            </div>
          )}
        </div>
      )}
      {error && (
        <p className="conv-tool-card__error" role="alert">
          {error}
        </p>
      )}
    </article>
  );
}

export function ConversationToolPicker({
  listId,
  matches,
  activeIndex,
  hasTools,
  onSelect,
}: {
  listId: string;
  matches: SavedPrompt[];
  activeIndex: number;
  hasTools: boolean;
  onSelect: (tool: SavedPrompt) => void;
}) {
  return (
    <div className="conv-dropdown conv-tool-picker">
      {matches.length ? (
        <div id={listId} role="listbox" aria-label="Saved tools">
          {matches.map((tool, index) => (
            <button
              type="button"
              key={tool.id}
              id={`${listId}-${index}`}
              className="conv-dropdown__item conv-tool-picker__option"
              role="option"
              aria-selected={index === activeIndex}
              tabIndex={-1}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => onSelect(tool)}
            >
              <AppIcon name={tool.id === -1 ? "capture-page" : "portion"} size={18} />
              <span dir="auto">{tool.title}</span>
            </button>
          ))}
        </div>
      ) : (
        <p id={listId} role="status">
          {hasTools ? "No matching tools." : "No saved tools yet."}
        </p>
      )}
    </div>
  );
}
