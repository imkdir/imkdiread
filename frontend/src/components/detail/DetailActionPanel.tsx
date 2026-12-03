import React, { Fragment, useEffect, useRef, useState } from "react";
import { AppIcon, type AppIconName } from "../AppIcon";
import { useElasticMedia } from "../../hooks/useElasticMedia";
import { OpeningWord } from "../OpeningWord";
import { PanelButton, PanelHeader, PanelSurface, SlidePanel } from "../../ui/panel";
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
  read?: boolean;
  liked?: boolean;
  shelved?: boolean;
  displayRating?: number;
  title?: string;
  onEdit?: () => void;
  editorContent?: React.ReactNode;
  isOpen: boolean;
  onToggle: () => void;
  progressContent: React.ReactNode;
  fileControls: React.ReactNode;
  error?: string;
  onToggleAction?: (action: DetailToggleAction) => void;
  onResetHoverRating?: () => void;
  onStarMouseMove?: (e: React.MouseEvent<Element>, starIndex: number) => void;
  onStarClick?: () => void;
}

export function BookInfoPanel({ isOpen, onToggle, children, editor = false, animateWidth = false }: {
  isOpen: boolean; onToggle: () => void; children: React.ReactNode; editor?: boolean; animateWidth?: boolean;
}) {
  return (
    <SlidePanel
      kind="menu"
      label="Book Info"
      size={editor ? "standard" : "compact"}
      animateWidth={animateWidth}
      mode={isOpen ? "open" : "closed"}
      onToggle={onToggle}
    >
      {editor ? children : (
        <PanelSurface as="div" scroll="surface" className="detail-action-main-content">
          {children}
        </PanelSurface>
      )}
    </SlidePanel>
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
  read = false,
  liked = false,
  shelved = false,
  displayRating = 0,
  title,
  onEdit,
  editorContent,
  isOpen,
  onToggle,
  progressContent,
  fileControls,
  error,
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

  useElasticMedia(coverStackRef, isOpen && Boolean(coverImageUrl) && !editorContent);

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
      {onToggleAction && <div className="detail-action-icons-row">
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
      </div>}
      {onStarClick && <div className="detail-rating-section">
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
                onMouseMove={(e) => onStarMouseMove?.(e, starIndex)}
                onClick={onStarClick}
                aria-label={`${starIndex} Star`}
              />
            );
          })}
        </div>
      </div>}

      {progressContent && (
        <div className="detail-action-progress">{progressContent}</div>
      )}
    </>
  );

  return (
    <BookInfoPanel isOpen={isOpen} onToggle={onToggle} editor={Boolean(editorContent)} animateWidth={Boolean(onEdit)}>
      {editorContent ?? <>
        {title && <PanelHeader title={title} trailing={onEdit && <PanelButton
          variant="icon" icon="edit" aria-label="Edit Book Info" title="Edit Book Info" onClick={onEdit} />} />}
        {coverImageUrl ? (
          <div className="detail-action-cover-stack elastic-media" ref={coverStackRef}>
            <div className="detail-action-cover-media elastic-media__content">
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
            {(onToggleAction || onStarClick || progressContent) && <div className="detail-action-cover-actions" inert={isAuthorPhotoVisible}>
              {coverControls}
            </div>}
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
          <p className={previewAuthorName ? "detail-action-description" : "reader-prose detail-action-introduction"}>
            {previewAuthorName ? description : <OpeningWord text={description} />}
          </p>
        )}
        {error && <p role="alert" className="bookmark-form__error">{error}</p>}
        {fileControls}
      </>}
    </BookInfoPanel>
  );
}
