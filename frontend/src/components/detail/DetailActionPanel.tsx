import React, { Fragment, useEffect, useRef, useState } from "react";
import { AppIcon, type AppIconName } from "../AppIcon";
import { ReaderSlidePanel } from "../ReaderEdgeBookmarks";
import type { AuthorQuotation } from "../../types";
import { formatTagLabel } from "../../utils/tags";
import type { DetailToggleAction } from "../../services/detailPageService";

interface DetailActionPanelProps {
  coverImageUrl: string | null | undefined;
  authors: string[];
  authorAvatars?: Record<string, string>;
  authorBios?: Record<string, string>;
  authorQuotes?: Record<string, AuthorQuotation>;
  introduction?: string | null;
  tags: string[];
  onSearch: (query: string) => void;
  read: boolean;
  liked: boolean;
  shelved: boolean;
  displayRating: number;
  isOpen: boolean;
  onToggle: () => void;
  progressContent: React.ReactNode;
  fileControls: React.ReactNode;
  onToggleAction: (action: DetailToggleAction) => void;
  onResetHoverRating: () => void;
  onStarMouseMove: (e: React.MouseEvent<Element>, starIndex: number) => void;
  onStarClick: () => void;
}

export function DetailActionPanel({
  coverImageUrl,
  authors,
  authorAvatars,
  authorBios,
  authorQuotes,
  introduction,
  tags,
  onSearch,
  read,
  liked,
  shelved,
  displayRating,
  isOpen,
  onToggle,
  progressContent,
  fileControls,
  onToggleAction,
  onResetHoverRating,
  onStarMouseMove,
  onStarClick,
}: DetailActionPanelProps) {
  const [showCoverActions, setShowCoverActions] = useState(false);
  const [authorPhoto, setAuthorPhoto] = useState<{ author: string; url: string }>();
  const [loadedAuthorPhotoUrl, setLoadedAuthorPhotoUrl] = useState<string>();
  const [showAuthorPhoto, setShowAuthorPhoto] = useState(false);
  const hoverTimer = useRef<number | undefined>(undefined);
  const authorTimer = useRef<number | undefined>(undefined);

  const [wasOpen, setWasOpen] = useState(isOpen);

  if (isOpen !== wasOpen) {
    setWasOpen(isOpen);
    if (!isOpen) {
      setShowCoverActions(false);
      setShowAuthorPhoto(false);
    }
  }

  useEffect(() => () => {
    window.clearTimeout(hoverTimer.current);
    window.clearTimeout(authorTimer.current);
  }, [isOpen]);

  function scheduleCoverActions(show: boolean) {
    window.clearTimeout(hoverTimer.current);
    hoverTimer.current = window.setTimeout(() => setShowCoverActions(show), 100);
  }

  function previewAuthor(author: string) {
    endAuthorPreview();
    const url = authorAvatars?.[author];
    if (!coverImageUrl || typeof url !== "string") return;

    setAuthorPhoto({ author, url });
    authorTimer.current = window.setTimeout(() => setShowAuthorPhoto(true), 500);
  }

  function endAuthorPreview() {
    window.clearTimeout(authorTimer.current);
    setShowAuthorPhoto(false);
  }

  const isAuthorPhotoVisible = showAuthorPhoto && authorPhoto?.url === loadedAuthorPhotoUrl;
  const previewAuthorName = isAuthorPhotoVisible ? authorPhoto?.author : undefined;
  const description = previewAuthorName ? authorBios?.[previewAuthorName] : introduction?.trimStart();
  const openingWord = previewAuthorName ? undefined : description?.match(/^\S+/)?.[0];
  const quotation = previewAuthorName ? authorQuotes?.[previewAuthorName] : undefined;

  const actions: { action: DetailToggleAction; active: boolean; icon: AppIconName; label: string }[] = [
    { action: "read", active: read, icon: read ? "check-circle-filled" : "check-circle", label: "Finished" },
    { action: "liked", active: liked, icon: liked ? "heart-filled" : "heart", label: liked ? "Liked" : "Like" },
    { action: "shelved", active: shelved, icon: shelved ? "clock-filled" : "clock", label: shelved ? "Shelved" : "Shelve" },
  ];
  const metadata = [
    ...authors.map((author) => ({ kind: "author", key: author, label: author })),
    ...tags.map((tag) => ({ kind: "tag", key: tag, label: formatTagLabel(tag) })),
  ];
  const coverControls = (
    <>
      <div className="detail-action-icons-row">
        {actions.map(({ action, active, icon, label }) => (
          <button
            type="button"
            key={action}
            className={`detail-action-icon-col${active ? " detail-action-icon-col--" + action + "-active" : ""}`}
            aria-pressed={active}
            onClick={() => onToggleAction(action)}
          >
            <AppIcon name={icon} className="detail-action-icon" />
            <span className="detail-action-label">{label}</span>
          </button>
        ))}
      </div>
      <div className="detail-rating-section">
        <div className="detail-stars-row" onMouseLeave={onResetHoverRating}>
          {[1, 2, 3, 4, 5].map((starIndex) => {
            let variant: "outline" | "half" | "filled" = "outline";
            if (displayRating >= starIndex * 2) {
              variant = "filled";
            } else if (displayRating === starIndex * 2 - 1) {
              variant = "half";
            }

            const isActive = displayRating >= starIndex * 2 - 1;

            return (
              <AppIcon
                key={starIndex}
                name={
                  variant === "filled"
                    ? "star-filled"
                    : variant === "half"
                      ? "star-half"
                      : "star"
                }
                className={`detail-star-icon ${isActive ? "detail-star-icon--active" : "detail-star-icon--inactive"}`}
                onMouseMove={(e) => onStarMouseMove(e, starIndex)}
                onClick={onStarClick}
                aria-label={`${starIndex} Star`}
              />
            );
          })}
        </div>
      </div>

      {progressContent && (
        <div className="detail-action-progress">{progressContent}</div>
      )}
    </>
  );

  return (
    <ReaderSlidePanel kind="menu" mode={isOpen ? "open" : "closed"} onToggle={onToggle}>
      <div className="reader-panel-surface detail-action-main-content">
        {coverImageUrl ? (
          <div
            className="detail-action-cover-stack"
            onPointerEnter={(event) => {
              if (event.pointerType !== "touch") scheduleCoverActions(true);
            }}
            onPointerLeave={() => scheduleCoverActions(false)}
          >
            <img src={coverImageUrl} alt="" className="detail-action-cover" />
            {authorPhoto && (
              <img
                key={authorPhoto.url}
                src={authorPhoto.url}
                alt=""
                className={`detail-action-author-photo${isAuthorPhotoVisible ? " is-visible" : ""}`}
                onLoad={() => setLoadedAuthorPhotoUrl(authorPhoto.url)}
              />
            )}
            <div className={showCoverActions ? "detail-action-cover-actions is-visible" : "detail-action-cover-actions"}>
              {coverControls}
            </div>
          </div>
        ) : (
          <div className="detail-action-cover-controls">{coverControls}</div>
        )}

        {metadata.length > 0 && (
          <div className="detail-action-metadata">
            {metadata.map(({ kind, key, label }, index) => (
              <Fragment key={kind + ":" + key}>
                {index > 0 && ", "}
                <button
                  type="button"
                  className={"detail-action-" + kind}
                  onClick={() => onSearch(label)}
                  onPointerEnter={kind === "author" ? (event) => {
                    if (event.pointerType !== "touch") previewAuthor(label);
                  } : undefined}
                  onPointerLeave={kind === "author" ? endAuthorPreview : undefined}
                >
                  {label}
                </button>
              </Fragment>
            ))}
          </div>
        )}
        {quotation && (
          <figure className="detail-action-author-quote">
            <blockquote>{quotation.text}</blockquote>
            <figcaption>{quotation.source}</figcaption>
          </figure>
        )}
        {typeof description === "string" && description && (
          <p className={previewAuthorName ? "detail-action-description" : "detail-action-description detail-action-introduction"}>
            {openingWord && <span className="detail-action-drop-cap">{openingWord}</span>}
            {openingWord ? description.slice(openingWord.length) : description}
          </p>
        )}
        {fileControls}
      </div>
    </ReaderSlidePanel>
  );
}
