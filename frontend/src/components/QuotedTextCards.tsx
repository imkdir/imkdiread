import { useId } from "react";

export function QuotedTextCards({
  texts,
  expanded,
  onToggle,
  onRemove,
}: {
  texts: string[];
  expanded: boolean;
  onToggle: () => void;
  onRemove?: (index: number) => void;
}) {
  const groupId = useId();
  if (!texts.length) return null;
  const inMessage = !onRemove;
  const showBadge = !inMessage || texts.length > 1;

  return (
    <div className={inMessage ? "quote-chat__quoted-texts quote-chat__quoted-texts--message" : "quote-chat__quoted-texts"}
      role="group" aria-label="Quoted texts">
      {texts.map((text, index) => {
        const number = index + 1;
        const textId = `${groupId}-${number}`;
        return (
          <div className="quote-chat__quoted-card" key={index}>
            <button
              type="button"
              className="quote-chat__quoted-toggle"
              aria-label={`Quoted text ${number}`}
              aria-expanded={expanded}
              aria-controls={textId}
              aria-describedby={expanded ? textId : undefined}
              onClick={onToggle}
            >
              <span id={textId} className="quote-chat__quoted-text">
                {text}
              </span>
              {showBadge && (
                <span className="quote-chat__quoted-badge" aria-hidden="true">
                  {number}
                </span>
              )}
            </button>
            {onRemove ? (
              <button
                type="button"
                className="quote-chat__quoted-remove"
                aria-label={`Remove quoted text ${number}`}
                onClick={() => onRemove(index)}
              >
                ×
              </button>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
