import type { ComponentProps } from "react";
import { PdfCover } from "../../components/PdfCover";
import { AppIcon } from "../../components/AppIcon";
import { SkeletonBlock } from "../panel";
import { ReadingCoverProgress } from "./ReadingProgress";
import "./PublicationCoverFrame.css";

// Artwork resolution and the association that supplied progress stay with the
// caller. The two result layouts only differ in geometry and badge size.
export function PublicationCoverFrame({ variant, cover, progress, finished }: {
  variant: "list" | "grid";
  cover: Pick<ComponentProps<typeof PdfCover>, "source" | "fallback">;
  progress?: { page: number; total: number };
  finished: boolean;
}) {
  return <div className={variant === "list" ? "search-page__cover-wrap" : "catalogue-grid__cover"}>
    <PdfCover {...cover} className={variant === "list" ? "search-page__cover" : "catalogue-grid__artwork"} />
    {progress && <ReadingCoverProgress {...progress} />}
    {finished && <AppIcon className="search-page__finished" name="check-circle-filled" size={variant === "list" ? 18 : 16} title="Finished" />}
  </div>;
}

// Skeleton geometry uses the same classes as the actual publication artwork.
export function PublicationCoverSkeleton({ variant }: { variant: "list" | "grid" }) {
  return variant === "list"
    ? <div className="search-page__cover-wrap"><SkeletonBlock className="search-page__cover" /></div>
    : <SkeletonBlock className="catalogue-grid__cover" />;
}
