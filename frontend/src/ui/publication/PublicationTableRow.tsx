import type { ComponentProps } from "react";
import type { PublicationCoverComponent } from "./publicationCoverContract";
import { PanelTableCell } from "../panel";
import "./PublicationTableRow.css";

const coverClasses = {
  library: "profile-library__file-cover",
  catalogue: "catalogue-dashboard__cover",
} as const;
type PublicationRowVariant = keyof typeof coverClasses;

// Also used by the inventory skeletons, so the placeholder has the same extent.
// eslint-disable-next-line react-refresh/only-export-components
export function publicationTableCoverClass(variant: PublicationRowVariant) {
  return coverClasses[variant];
}

type Props = Omit<ComponentProps<typeof PanelTableCell>, "layout" | "icon" | "iconSize"> & {
  Cover: PublicationCoverComponent;
  variant: PublicationRowVariant;
  cover: { source?: string | File; fallback?: string };
};

// The caller has already selected the Work or exact association and its cover.
// This component owns presentation only; it never resolves an association.
export function PublicationTableRow({ variant, cover, Cover, ...cell }: Props) {
  return <PanelTableCell {...cell} layout={variant === "library" ? "stack" : "inline"}
    icon={<Cover {...cover} className={publicationTableCoverClass(variant)} />} />;
}
