import React, { useRef, useState } from "react";
import "./ProgressBar.css";

export function ReadingProgressMeter({ page, total, label }: { page: number; total: number; label: string }) {
  return <progress className="reading-progress-meter" value={page} max={total} aria-label={label} />;
}

interface Props {
  pageCount: number;
  firstPage?: number;
  currentPage?: number;
  style?: React.CSSProperties;
  isSaving?: boolean;
  onSavePage?: (pageNumber: number) => Promise<boolean>;
}

export function ProgressBar({
  pageCount: page_count,
  firstPage = 1,
  currentPage: current_page,
  style,
  isSaving = false,
  onSavePage,
}: Props) {
  const [previewPage, setPreviewPage] = useState<number | null>(null);
  const [isEditing, setIsEditing] = useState(false);
  const [draftValue, setDraftValue] = useState("");
  const inputRef = useRef<HTMLInputElement | null>(null);

  if (page_count < firstPage) {
    return <div className="progress-bar progress-bar--empty" style={style} aria-hidden="true">
      <span className="progress-bar__controls">0 / 0</span>
    </div>;
  }

  const resolvedCurrentPage = current_page ?? 0;
  const displayedPage = previewPage ?? resolvedCurrentPage;
  const length = page_count - firstPage + 1;
  const progress = Math.max(0, Math.min(100, ((displayedPage - firstPage + 1) / length) * 100));
  const labelCapacity = Math.max(resolvedCurrentPage, page_count);

  function pageAt(clientX: number, track: HTMLButtonElement) {
    const { left, width } = track.getBoundingClientRect();
    if (width <= 0) return resolvedCurrentPage;
    const fraction = (clientX - left) / width;
    return Math.max(firstPage, Math.min(page_count, firstPage - 1 + Math.ceil(fraction * length)));
  }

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

    const nextPage = Number.parseInt(trimmed, 10);

    if (!Number.isInteger(nextPage) || nextPage <= 0) {
      resetEditing();
      return;
    }

    if (nextPage === resolvedCurrentPage) {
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
        aria-label={`Set reading progress. Page ${resolvedCurrentPage} of ${page_count}`}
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
          if (nextPage !== resolvedCurrentPage) void onSavePage?.(nextPage);
        }}
      >
        <span className="progress-bar__fill" style={{ width: `${progress}%` }} />
      </button>

      <div className="progress-bar__controls">
        <span className="progress-bar__label progress-bar__label-width" aria-hidden="true">
          {`${labelCapacity} / ${page_count}`}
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
            title={onSavePage ? "Edit current page" : undefined}
          >
            {`${displayedPage} / ${page_count}`}
          </button>
        )}
      </div>
    </div>
  );
}
