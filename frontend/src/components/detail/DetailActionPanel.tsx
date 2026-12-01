import React, { useEffect, useRef, useState } from "react";
import { AppIcon, type AppIconName } from "../AppIcon";
import { ReaderEdgeBookmark } from "../ReaderEdgeBookmarks";
import { useReaderSlideTiming } from "../../hooks/useReaderSlideTiming";
import { showToast } from "../../utils/toast";
import { uploadWorkCover } from "../../services/detailPageService";

export type DetailActionType = "read" | "liked" | "shelved";

interface DetailActionPanelProps {
  workId: string;
  coverImageUrl: string | null | undefined;
  isAdmin: boolean;
  onCoverUploadSuccess: () => Promise<void>;
  read: boolean;
  liked: boolean;
  shelved: boolean;
  displayRating: number;
  isOpen: boolean;
  onToggle: () => void;
  progressContent: React.ReactNode;
  fileControls: React.ReactNode;
  onToggleAction: (action: DetailActionType) => void;
  onResetHoverRating: () => void;
  onStarMouseMove: (e: React.MouseEvent<Element>, starIndex: number) => void;
  onStarClick: () => void;
}

export function DetailActionPanel({
  workId,
  coverImageUrl,
  isAdmin,
  onCoverUploadSuccess,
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
  const fileInputRef = useRef<HTMLInputElement>(null);
  const slideRef = useReaderSlideTiming<HTMLElement>();
  const [isUploading, setIsUploading] = useState(false);
  const [showCoverActions, setShowCoverActions] = useState(false);
  const hoverTimer = useRef<number | undefined>(undefined);

  useEffect(() => {
    if (!isOpen) {
      window.clearTimeout(hoverTimer.current);
      setShowCoverActions(false);
    }
    return () => window.clearTimeout(hoverTimer.current);
  }, [isOpen]);

  function scheduleCoverActions(show: boolean) {
    window.clearTimeout(hoverTimer.current);
    hoverTimer.current = window.setTimeout(() => setShowCoverActions(show), 100);
  }

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setIsUploading(true);
    try {
      await uploadWorkCover(workId, file);
      showToast("Cover updated.", { tone: "success" });
      await onCoverUploadSuccess();
    } catch (error) {
      showToast(
        error instanceof Error ? error.message : "Failed to upload cover.",
        { tone: "error" },
      );
    } finally {
      setIsUploading(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
    }
  };

  const actions: { action: DetailActionType; active: boolean; icon: AppIconName; label: string }[] = [
    { action: "read", active: read, icon: read ? "eye-filled" : "eye", label: "Read" },
    { action: "liked", active: liked, icon: liked ? "heart-filled" : "heart", label: liked ? "Liked" : "Like" },
    { action: "shelved", active: shelved, icon: shelved ? "clock-filled" : "clock", label: shelved ? "Shelved" : "Shelve" },
  ];
  const actionRow = (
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
  );

  return (
    <aside
      ref={slideRef}
      aria-label="Book menu"
      className={`reader-slide detail-action-panel${isOpen ? "" : " drawer-closed"}`}
    >
      <ReaderEdgeBookmark kind="menu" isOpen={isOpen} onToggle={onToggle} />
      <div id="reader-menu-panel" className="reader-slide__content detail-action-main-content" inert={!isOpen}>
        {coverImageUrl ? (
          <div
            className="detail-action-cover-stack"
            onPointerEnter={(event) => {
              if (event.pointerType !== "touch") scheduleCoverActions(true);
            }}
            onPointerLeave={() => scheduleCoverActions(false)}
          >
            <img src={coverImageUrl} alt="" className="detail-action-cover" />
            <div className={showCoverActions ? "detail-action-cover-actions is-visible" : "detail-action-cover-actions"}>
              {actionRow}
            </div>
          </div>
        ) : isAdmin ? (
          <div className="detail-action-row">
            <input
              type="file"
              ref={fileInputRef}
              onChange={handleFileChange}
              accept="image/png"
              hidden
            />
            <button
              onClick={() => fileInputRef.current?.click()}
              className="detail-action-button"
              disabled={isUploading}
            >
              <AppIcon name="edit" size={16} />
              <span className="detail-action-label">
                {isUploading ? "Uploading..." : "Upload cover..."}
              </span>
            </button>
          </div>
        ) : null}

        {!coverImageUrl && actionRow}

        <hr className="detail-divider" />

        <div className="detail-rating-section">
          <span className="detail-action-label">Rate</span>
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
          <>
            <hr className="detail-divider" />
            <div className="detail-action-row detail-action-progress">{progressContent}</div>
          </>
        )}
        {fileControls}
      </div>
    </aside>
  );
}
