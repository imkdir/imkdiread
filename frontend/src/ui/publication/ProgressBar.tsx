import { containsReadingPage, readingRangeLength } from "../../../../shared/readingRange.mjs";
import React, { useRef, useState } from "react";
import "./ProgressBar.css";

interface Props {
  endPage: number;
  firstPage?: number;
  currentPage?: number;
  style?: React.CSSProperties;
  isSaving?: boolean;
  onSavePage?: (pageNumber: number) => Promise<boolean>;
}

export function ProgressBar({
  endPage,
  firstPage = 1,
  currentPage,
  style,
  isSaving = false,
  onSavePage,
}: Props) {
  const [previewPage, setPreviewPage] = useState<number | null>(null);
  const [isEditing, setIsEditing] = useState(false);
  const [draftValue, setDraftValue] = useState("");
  const inputRef = useRef<HTMLInputElement | null>(null);

  const range = { start: firstPage, end: endPage };
  const length = readingRangeLength(range);
  if (length === undefined) {
    return <div className="progress-bar progress-bar--empty" style={style} aria-hidden="true">
      <span className="progress-bar__controls">&nbsp;</span>
    </div>;
  }

  const savedPage = currentPage !== undefined && containsReadingPage(range, currentPage) ? currentPage : undefined;
  const resolvedCurrentPage = savedPage ?? firstPage;
  const displayedPage = previewPage ?? resolvedCurrentPage;
  const progress = (displayedPage - firstPage + 1) / length * 100;

  const pageAt = (clientX: number, track: HTMLButtonElement) => {
    const { left, width } = track.getBoundingClientRect();
    if (width <= 0) return resolvedCurrentPage;
    const fraction = (clientX - left) / width;
    return Math.max(firstPage, Math.min(endPage, firstPage - 1 + Math.ceil(fraction * length)));
  };

  const beginEditing = () => {
    setPreviewPage(null);
    setDraftValue(String(resolvedCurrentPage));
    setIsEditing(true);

    requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
  };

  const resetEditing = () => {
    setDraftValue("");
    setIsEditing(false);
  };

  const commitDraft = async () => {
    const trimmed = draftValue.trim();

    if (!trimmed) {
      resetEditing();
      return;
    }

    const nextPage = Number(trimmed);

    if (!containsReadingPage(range, nextPage)) {
      resetEditing();
      return;
    }

    if (nextPage === savedPage) {
      resetEditing();
      return;
    }

    if (!onSavePage) {
      resetEditing();
      return;
    }

    const success = await onSavePage(nextPage);

    if (!success) {
      setDraftValue(String(resolvedCurrentPage));
    }

    setIsEditing(false);
  };

  const cancelEditing = () => {
    resetEditing();
  };

  return (
    <div className="progress-bar" style={style}>
      <button
        type="button"
        className="progress-bar__track"
        aria-label={`Set reading progress. Page ${resolvedCurrentPage} of ${endPage}`}
        disabled={!onSavePage || isSaving || isEditing}
        onPointerMove={(event) => {
          if (event.pointerType !== "touch" && !event.currentTarget.disabled) {
            setPreviewPage(pageAt(event.clientX, event.currentTarget));
          }
        }}
        onPointerLeave={() => setPreviewPage(null)}
        onPointerCancel={() => setPreviewPage(null)}
        onClick={(event) => {
          if (event.detail === 0) {
            beginEditing();
            return;
          }
          const nextPage = pageAt(event.clientX, event.currentTarget);
          if (nextPage !== savedPage) void onSavePage?.(nextPage);
        }}
      >
        <span className="progress-bar__fill" style={{ width: `${progress}%` }} />
      </button>

      <div className="progress-bar__controls">
        <span className="progress-bar__label progress-bar__label-width" aria-hidden="true">
          {`${endPage} / ${endPage}`}
        </span>
        {isEditing ? (
          <input
            ref={inputRef}
            type="text"
            inputMode="numeric"
            pattern="[0-9]*"
            value={draftValue}
            disabled={isSaving}
            className="progress-bar__input"
            aria-label="Current page"
            onChange={(event) => {
              setDraftValue(event.target.value.replace(/[^\d]/g, ""));
            }}
            onBlur={() => {
              void commitDraft();
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                event.currentTarget.blur();
              } else if (event.key === "Escape") {
                event.preventDefault();
                cancelEditing();
              }
            }}
          />
        ) : (
          <button
            type="button"
            className="progress-bar__label progress-bar__label-button"
            onClick={beginEditing}
            disabled={isSaving || !onSavePage}
            title={onSavePage ? firstPage > 1 ? `Edit reading page (PDF pages ${firstPage}–${endPage})` : "Edit" : undefined}
          >
            {`${displayedPage} / ${endPage}`}
          </button>
        )}
      </div>
    </div>
  );
}
