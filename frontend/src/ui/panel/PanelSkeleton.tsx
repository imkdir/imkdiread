import type { CSSProperties } from "react";
import { PanelGroupedTable, PanelTableCell } from "./PanelTable";
import "./PanelSkeleton.css";

/** Decorative placeholders retain the line box of the text they replace. */
export function SkeletonLine({ width = "100%" }: { width?: CSSProperties["width"] }) {
  return <span aria-hidden="true" className="plato-skeleton-line" style={{ width }} />;
}

export function SkeletonBlock({ width, height, className, round = false }: {
  width?: CSSProperties["width"];
  height?: CSSProperties["height"];
  className?: string;
  round?: boolean;
}) {
  return <span aria-hidden="true" className={["plato-skeleton-block", round && "plato-skeleton-block--round", className].filter(Boolean).join(" ")} style={{ width, height }} />;
}

export function SkeletonStatus({ label }: { label: string }) {
  return <span className="plato-skeleton-status" role="status">{label}</span>;
}

export function PanelTableSkeleton({ label, count = 6, avatarClassName, leadingIconSize, rowClassName, trailing = false }: {
  label: string;
  count?: number;
  avatarClassName?: string;
  leadingIconSize?: number;
  rowClassName?: string;
  trailing?: boolean;
}) {
  return <>
    <SkeletonStatus label={label} />
    <PanelGroupedTable busy>
      {Array.from({ length: count }, (_, i) => <PanelTableCell key={i}
        className={rowClassName}
        icon={avatarClassName ? <SkeletonBlock className={avatarClassName} round /> : leadingIconSize ? <SkeletonBlock width={leadingIconSize} height={leadingIconSize} /> : undefined}
        title={<SkeletonLine width={["64%", "46%", "78%"][i % 3]} />}
        subtitle={trailing ? <SkeletonLine width="2ch" /> : undefined}
      />)}
    </PanelGroupedTable>
  </>;
}
