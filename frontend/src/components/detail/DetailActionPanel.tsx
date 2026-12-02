import React, { Fragment, useEffect, useRef, useState } from "react";
import { AppIcon, type AppIconName } from "../AppIcon";
import { OpeningWord } from "../OpeningWord";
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

export function BookInfoPanel({ isOpen, onToggle, children, editor = false }: {
  isOpen: boolean; onToggle: () => void; children: React.ReactNode; editor?: boolean;
}) {
  return (
    <ReaderSlidePanel kind="menu" label="Book Info" className={editor ? "reader-edge-panel--book-editor" : undefined} mode={isOpen ? "open" : "closed"} onToggle={onToggle}>
      <div className="reader-panel-surface detail-action-main-content">{children}</div>
    </ReaderSlidePanel>
  );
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
  const [authorPhoto, setAuthorPhoto] = useState<{ author: string; url: string }>();
  const [loadedAuthorPhotoUrl, setLoadedAuthorPhotoUrl] = useState<string>();
  const [showAuthorPhoto, setShowAuthorPhoto] = useState(false);
  const coverStackRef = useRef<HTMLDivElement>(null);
  const authorTimer = useRef<number | undefined>(undefined);

  const [wasOpen, setWasOpen] = useState(isOpen);

  if (isOpen !== wasOpen) {
    setWasOpen(isOpen);
    if (!isOpen) setShowAuthorPhoto(false);
  }

  useEffect(() => () => window.clearTimeout(authorTimer.current), [isOpen]);

  useEffect(() => {
    const cover = coverStackRef.current;
    const scrollPane = cover?.parentElement;
    if (!isOpen || !cover || !scrollPane) return;

    let lastLift = 0;
    function updateCoverStretch() {
      if (!cover || !scrollPane) return;

      // Only elastic scrolling past the top stretches the image.
      const lift = Math.max(0, -scrollPane.scrollTop);
      if (lift === lastLift) return;
      lastLift = lift;
      cover.style.setProperty("--detail-cover-lift", lift + "px");
      cover.style.setProperty("--detail-cover-scale", String(1 + lift / Math.max(1, cover.offsetHeight)));
      cover.toggleAttribute("data-stretching", lift > 0);
    }

    scrollPane.addEventListener("scroll", updateCoverStretch, { passive: true });
    scrollPane.addEventListener("scrollend", updateCoverStretch);
    return () => {
      scrollPane.removeEventListener("scroll", updateCoverStretch);
      scrollPane.removeEventListener("scrollend", updateCoverStretch);
      cover.style.removeProperty("--detail-cover-lift");
      cover.style.removeProperty("--detail-cover-scale");
      cover.removeAttribute("data-stretching");
    };
  }, [coverImageUrl, isOpen]);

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
  const quotation = previewAuthorName ? authorQuotes?.[previewAuthorName] : undefined;

  const actions: { action: DetailToggleAction; active: boolean; icon: AppIconName; label: string }[] = [
    { action: "read", active: read, icon: read ? "check-circle-filled" : "check-circle", label: "Finished" },
    { action: "liked", active: liked, icon: liked ? "heart-filled" : "heart", label: liked ? "Liked" : "Like" },
    { action: "shelved", active: shelved, icon: shelved ? "clock-filled" : "clock", label: shelved ? "Shelved" : "Shelve" },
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
    <BookInfoPanel isOpen={isOpen} onToggle={onToggle}>
      {coverImageUrl ? (
        <div className="detail-action-cover-stack" ref={coverStackRef}>
          <div className="detail-action-cover-media">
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
          </div>
          <div className="detail-action-cover-actions" inert={isAuthorPhotoVisible}>
            {coverControls}
          </div>
        </div>
      ) : (
        <div className="detail-action-cover-controls">{coverControls}</div>
      )}

      {(authors.length > 0 || tags.length > 0) && (
        <div className="detail-action-metadata">
          {authors.length > 0 && (
            <div className="detail-action-authors">
              {authors.map((author, index) => (
                <Fragment key={author}>
                  {index > 0 && ", "}
                  <button
                    type="button"
                    className="detail-action-author"
                    onClick={() => onSearch(author)}
                    onPointerEnter={(event) => {
                      if (event.pointerType !== "touch") previewAuthor(author);
                    }}
                    onPointerLeave={endAuthorPreview}
                  >
                    {author}
                  </button>
                </Fragment>
              ))}
            </div>
          )}
          {tags.length > 0 && (
            <div className="detail-action-tags">
              {tags.map((tag, index) => {
                const label = formatTagLabel(tag);
                return (
                  <Fragment key={tag}>
                    {index > 0 && ", "}
                    <button type="button" className="detail-action-tag" onClick={() => onSearch(label)}>
                      {label}
                    </button>
                  </Fragment>
                );
              })}
            </div>
          )}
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
          {previewAuthorName ? description : <OpeningWord text={description} />}
        </p>
      )}
      {fileControls}
    </BookInfoPanel>
  );
}
