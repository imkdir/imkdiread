import React, { Fragment, useEffect, useRef, useState } from "react";
import { AppIcon, type AppIconName } from "../AppIcon";
import { useElasticMedia } from "../../hooks/useElasticMedia";
import { DropCap } from "../../ui/typography/DropCap";
import { PdfCover } from "../PdfCover";
import { ContributorLinks } from "../ContributorLinks";
import { PanelBody, PanelButton, PanelFooter, PanelHeader, PanelIssue, PanelSurface, SlidePanel } from "../../ui/panel";
import type { AuthorQuotation } from "../../types";
import { prepareAuthorArtwork } from "../../ui/panel/authorArtworkTransition";
import { createWorkShare } from "../../services/workShare";
import { formatTagLabel } from "../../utils/tags";
import type { DetailToggleAction } from "../../services/detailPageService";

interface DetailActionPanelProps {
  workId: string;
  shareWork?: { id: string; title: string; progress?: { page: number; count: number } };
  coverImageUrl: string | null | undefined;
  fallbackCoverUrl?: string | null;
  deferCoverFallback?: boolean;
  authors: string[];
  translators?: string[];
  editors?: string[];
  authorAvatars?: Record<string, string>;
  authorBios?: Record<string, string>;
  authorQuotes?: Record<string, AuthorQuotation>;
  introduction?: string | null;
  tags: string[];
  onSearch: (query: string) => void;
  read?: boolean;
  liked?: boolean;
  shelved?: boolean;
  rating?: number;
  onEdit?: () => void;
  editorContent?: React.ReactNode;
  isOpen: boolean;
  onToggle: () => void;
  progressContent: React.ReactNode;
  fileControls: React.ReactNode;
  error?: string;
  onToggleAction?: (action: DetailToggleAction) => void;
  onRatingChange?: (rating: number) => void;
}

export function BookInfoPanel({ isOpen, onToggle, children, header, footer, issue, editor = false, animateWidth = false, handoffWorkId }: {
  isOpen: boolean; onToggle: () => void; children: React.ReactNode; header?: React.ReactNode; footer?: React.ReactNode; issue?: React.ReactNode; editor?: boolean; animateWidth?: boolean; handoffWorkId?: string;
}) {
  return (
    <SlidePanel
      kind="menu"
      handoffWorkId={handoffWorkId}
      label="Work Info"
      size={editor ? "standard" : "compact"}
      animateWidth={animateWidth}
      mode={isOpen ? "open" : "closed"}
      onToggle={onToggle}
    >
      {editor ? children : (
        <div className="detail-action-frame">
          <PanelSurface as="div" className="detail-action-main-content">
            {header}
            <PanelBody gap="sm" className="detail-action-scroll">{children}</PanelBody>
            {footer}
            {issue}
          </PanelSurface>
        </div>
      )}
    </SlidePanel>
  );
}

export function DetailActionPanel({
  workId,
  shareWork,
  coverImageUrl,
  fallbackCoverUrl,
  deferCoverFallback = false,
  authors, translators = [], editors = [],
  authorAvatars,
  authorBios,
  authorQuotes,
  introduction,
  tags,
  onSearch,
  read = false,
  liked = false,
  shelved = false,
  rating = 0,
  onEdit,
  editorContent,
  isOpen,
  onToggle,
  progressContent,
  fileControls,
  error,
  onToggleAction,
  onRatingChange,
}: DetailActionPanelProps) {
  const [contributorRole, setContributorRole] = useState<"translators" | "editors">("translators");
  const visibleRole = contributorRole === "translators" && !translators.length && editors.length ? "editors" : contributorRole === "editors" && !editors.length && translators.length ? "translators" : contributorRole;
  const names = visibleRole === "translators" ? translators : editors;
  const [hoverRating, setHoverRating] = useState(0);
  const [authorPhoto, setAuthorPhoto] = useState<{ author: string; url: string }>();
  const [loadedAuthorPhotoUrl, setLoadedAuthorPhotoUrl] = useState<string>();
  const [showAuthorPhoto, setShowAuthorPhoto] = useState(false);
  const [shareState, setShareState] = useState<{ id: string; pending?: boolean; url?: string; error?: string; copied?: boolean }>();
  const currentShare = shareState?.id === shareWork?.id ? shareState : undefined;
  const shareBusy = useRef(false);
  const copiedTimer = useRef<number | undefined>(undefined);
  const currentShareId = useRef(shareWork?.id);
  currentShareId.current = shareWork?.id;
  useEffect(() => {
    currentShareId.current = shareWork?.id;
    setShareState(state => state?.id === shareWork?.id ? state : undefined);
    return () => { currentShareId.current = undefined; window.clearTimeout(copiedTimer.current); };
  }, [shareWork?.id]);
  const coverStackRef = useRef<HTMLDivElement>(null);
  const authorTimer = useRef<number | undefined>(undefined);

  const overviewActive = isOpen && !editorContent;
  const [wasOverviewActive, setWasOverviewActive] = useState(overviewActive);

  if (overviewActive !== wasOverviewActive) {
    setWasOverviewActive(overviewActive);
    if (!overviewActive) {
      setShowAuthorPhoto(false);
      setHoverRating(0);
    }
  }

  useEffect(() => () => window.clearTimeout(authorTimer.current), [overviewActive]);

  useElasticMedia(coverStackRef, overviewActive, { containedTouchPull: true });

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

  // A retained hover portrait must track the current contributor projection,
  // including a replacement image at the same author's identity.
  const currentAuthorPhotoUrl = authorPhoto ? authorAvatars?.[authorPhoto.author] : undefined;
  useEffect(() => {
    if (!authorPhoto || authorPhoto.url === currentAuthorPhotoUrl) return;
    if (currentAuthorPhotoUrl) setAuthorPhoto({ ...authorPhoto, url: currentAuthorPhotoUrl });
    else { setAuthorPhoto(undefined); setShowAuthorPhoto(false); }
  }, [authorPhoto, currentAuthorPhotoUrl]);
  const isAuthorPhotoVisible = overviewActive && showAuthorPhoto && Boolean(authorPhoto && authorPhoto.url === currentAuthorPhotoUrl && authorPhoto.url === loadedAuthorPhotoUrl);
  const previewAuthorName = isAuthorPhotoVisible ? authorPhoto?.author : undefined;
  const description = previewAuthorName ? authorBios?.[previewAuthorName] : introduction?.trimStart();
  function searchAuthor(author: string) {
    const avatar = authorAvatars?.[author];
    if (avatar) {
      const image = coverStackRef.current?.querySelector<HTMLImageElement>(".detail-action-author-photo.is-visible");
      const scope = coverStackRef.current?.parentElement;
      const canFly = Boolean(image && previewAuthorName === author);
      prepareAuthorArtwork({ name: author, avatar, bio: authorBios?.[author] ?? "",
        imageFrame: canFly ? image?.getBoundingClientRect() : undefined,
        labels: canFly ? Array.from(scope?.querySelectorAll<HTMLElement>(".detail-action-metadata, .detail-action-author-quote, .detail-action-description") ?? []).map(node => {
          const element = node.cloneNode(true) as HTMLElement;
          const style = getComputedStyle(node);
          element.style.color = style.color; element.style.font = style.font; element.style.lineHeight = style.lineHeight; element.style.padding = style.padding; element.style.boxSizing = "border-box";
          return { element, frame: node.getBoundingClientRect() };
        }) : undefined,
      });
    }
    onSearch(author);
  }
  const quotation = previewAuthorName ? authorQuotes?.[previewAuthorName] : undefined;
  const displayRating = hoverRating || rating;

  async function share() {
    if (!shareWork || shareBusy.current) return;
    shareBusy.current = true;
    window.clearTimeout(copiedTimer.current);
    const id = shareWork.id;
    setShareState({ id, pending: true });
    try {
      const body = coverStackRef.current?.parentElement ?? undefined;
      const link = createWorkShare(id, body).then(({ url }) => {
        if (currentShareId.current !== id) throw new Error("Work changed.");
        return url;
      });
      // WebKit requires clipboard.write to start during the original gesture.
      // Supplying a promised Blob permits the optional snapshot to resolve later.
      let deferredCopy: Promise<boolean> | undefined;
      if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
        try {
          const payload = link.then(url => new Blob([url], { type: "text/plain" }));
          // Some implementations reject promised ClipboardItem data synchronously.
          // Observe the payload even when that happens.
          void payload.catch(() => {});
          deferredCopy = navigator.clipboard.write([
            new ClipboardItem({ "text/plain": payload }),
          ]).then(() => true, () => false);
        } catch { /* Fall back to writeText or manual copy. */ }
      }
      const url = await link;
      if (currentShareId.current !== id) return;
      try {
        const copied = await deferredCopy;
        if (currentShareId.current !== id) return;
        if (!copied) await navigator.clipboard.writeText(url);
        if (currentShareId.current !== id) return;
        setShareState({ id, copied: true });
        copiedTimer.current = window.setTimeout(() => {
          setShareState(state => state?.id === id && state.copied ? undefined : state);
        }, 2000);
      } catch { if (currentShareId.current === id) setShareState({ id, url }); }
    } catch (error) { if (currentShareId.current === id) setShareState({ id, error: error instanceof Error ? error.message : "Couldn’t share Work." }); }
    finally { shareBusy.current = false; }
  }

  const actions: { action: DetailToggleAction; active: boolean; icon: AppIconName; label: string }[] = [
    { action: "read", active: read, icon: read ? "check-circle-filled" : "check-circle", label: read ? "Finished" : "Finish" },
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
            className={`detail-action-icon-col detail-action-icon-col--${action}${active ? " detail-action-icon-col--" + action + "-active" : ""}`}
            aria-pressed={active}
            onClick={() => onToggleAction(action)}
          >
            <AppIcon name={icon} className="detail-action-icon" />
            <span className="detail-action-label">{label}</span>
          </button>
        ))}
      </div>}
      {onRatingChange && <div className="detail-rating-section">
        <div className="detail-stars-row" onPointerLeave={() => setHoverRating(0)}>
          {[1, 2, 3, 4, 5].map((starIndex) => {
            let variant: "outline" | "half" | "filled" = "outline";
            if (displayRating >= starIndex * 2) {
              variant = "filled";
            } else if (displayRating === starIndex * 2 - 1) {
              variant = "half";
            }

            const isActive = displayRating >= starIndex * 2 - 1;
            const ratingAt = (event: React.MouseEvent<SVGSVGElement>) => {
              const rect = event.currentTarget.getBoundingClientRect();
              return starIndex * 2 - Number(event.clientX < rect.left + rect.width / 2);
            };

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
                onPointerMove={(event) => {
                  if (event.pointerType !== "touch") setHoverRating(ratingAt(event));
                }}
                onClick={(event) => onRatingChange(ratingAt(event))}
                aria-label={`${starIndex} ${starIndex === 1 ? "star" : "stars"}`}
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
    <BookInfoPanel handoffWorkId={!editorContent ? workId : undefined} isOpen={isOpen} onToggle={onToggle} editor={Boolean(editorContent)} animateWidth={Boolean(onEdit || editorContent)}
      footer={overviewActive && shareWork ? <PanelFooter visibility={currentShare?.pending || currentShare?.copied || currentShare?.url || currentShare?.error ? "always" : "body-hover"} trailing={<PanelButton variant="icon" bordered icon={currentShare?.copied ? "check-circle" : "square-arrow-up"} loading={currentShare?.pending} disabled={currentShare?.pending} aria-label={currentShare?.copied ? "Link Copied!" : "Share"} aria-busy={currentShare?.pending} onClick={() => void share()} title={currentShare?.pending ? "Sharing…" : currentShare?.copied ? "Copied" : "Share"} />} /> : undefined}
      issue={currentShare?.url ? <PanelIssue key={currentShare.url} message="Copy share link" onDismiss={() => setShareState(undefined)}
        action={<input className="reader-panel-search detail-action-share-url" aria-label="Share link" readOnly value={currentShare.url} onFocus={event => event.currentTarget.select()} />} />
        : (currentShare?.error || error) ? <PanelIssue key={currentShare?.error || error} message={currentShare?.error || error || ""} onDismiss={currentShare?.error ? () => setShareState(undefined) : undefined} /> : undefined}
      header={overviewActive && (onEdit || fileControls) ? <PanelHeader visibility="content-hover" leading={fileControls} trailing={onEdit && <PanelButton variant="icon" icon="pencil-square" aria-label="Edit Work Info" title="Edit" onClick={onEdit} />} /> : undefined}>
      {editorContent ?? <>
        <div className="detail-action-cover-stack elastic-media" data-panel-chrome-reveal ref={coverStackRef}>
          <div className="detail-action-cover-media elastic-media__content">
            <PdfCover source={coverImageUrl || undefined} fallback={fallbackCoverUrl || undefined}
              className="detail-action-cover" eager deferFallback={deferCoverFallback} fallbackActive={isOpen} />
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
          {(onToggleAction || onRatingChange || progressContent) && <div className={`detail-action-cover-actions${isOpen ? "" : " is-panel-closed"}`} inert={!isOpen || isAuthorPhotoVisible}>
            {coverControls}
          </div>}
        </div>

        {(authors.length > 0 || tags.length > 0) && (
          <div className="detail-action-metadata">
            {authors.length > 0 && (
              <div className="detail-action-authors">
                <ContributorLinks names={authors} className="detail-action-author" onSelect={searchAuthor} onPreview={previewAuthor} onEndPreview={endAuthorPreview} />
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
            {quotation.source && <figcaption>{quotation.source}</figcaption>}
          </figure>
        )}
        {typeof description === "string" && description && (
          <p className={previewAuthorName ? "reader-prose detail-action-description" : "reader-prose detail-action-introduction"}>
            <DropCap text={description} />
          </p>
        )}
        {(translators.length > 0 || editors.length > 0) && <div className="detail-action-metadata detail-action-contributors">
          <div className="detail-action-contributor-tabs" role="group" aria-label="Contributors">
            {(["translators", "editors"] as const).map(role => <button type="button" key={role} aria-pressed={visibleRole === role} onClick={() => setContributorRole(role)} disabled={role === "translators" ? !translators.length : !editors.length}>{role === "translators" ? "Translators" : "Editors"}</button>)}
          </div>
          <ContributorLinks names={names} className="detail-action-tag" onSelect={onSearch} />
        </div>}
      </>}
    </BookInfoPanel>
  );
}
