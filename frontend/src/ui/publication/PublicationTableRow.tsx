import type { ComponentProps } from "react";
import { PdfCover } from "../../components/PdfCover";
import { PanelTableCell } from "../panel";
import "./PublicationTableRow.css";

const coverClasses = {
  library: "profile-library__file-cover",
  catalogue: "catalogue-dashboard__cover",
} as const;
type PublicationRowVariant = keyof typeof coverClasses;

// Also used by the inventory skeletons, so the placeholder has the same extent.
export function publicationTableCoverClass(variant: PublicationRowVariant) {
  return coverClasses[variant];
}

type Props = Omit<ComponentProps<typeof PanelTableCell>, "layout" | "icon" | "iconSize"> & {
  variant: PublicationRowVariant;
  cover: Pick<ComponentProps<typeof PdfCover>, "source" | "fallback">;
};

// The caller has already selected the Work or exact association and its cover.
// This component owns presentation only; it never resolves an association.
export function PublicationTableRow({ variant, cover, ...cell }: Props) {
  return <PanelTableCell {...cell} layout={variant === "library" ? "stack" : "inline"}
    icon={<PdfCover {...cover} className={publicationTableCoverClass(variant)} />} />;
}
