import "./Collection.css";
import type { ComponentPropsWithRef, ReactNode } from "react";
import { PanelGroupedTable, SkeletonStatus } from "../panel";
export { toggleCollectionSelection } from "./selection";

type SearchProps = Omit<ComponentPropsWithRef<"input">, "type" | "value" | "onChange"> & {
  value: string;
  onValueChange: (value: string) => void;
};

/** Controlled native search field. Filtering, debouncing and retrieval belong to its caller. */
export function CollectionSearch({ value, onValueChange, className, ...props }: SearchProps) {
  return <input {...props} type="search" className={["reader-panel-search", className].filter(Boolean).join(" ")}
    value={value} onChange={event => onValueChange(event.currentTarget.value)} />;
}

export function CollectionEmpty({ children, announce = true, as: Element = "p" }: {
  children: ReactNode; announce?: boolean; as?: "p" | "div";
}) {
  return <Element className="plato-page-empty"
    role={announce ? "status" : undefined}>{children}</Element>;
}

/** The caller decides which presentation state applies, including whether stale rows remain visible. */
export function CollectionResults({ state, pending, empty, children }: {
  state: "loading" | "empty" | "ready";
  pending?: ReactNode;
  empty?: ReactNode;
  children: ReactNode;
}) {
  if (state === "loading") return <>{pending}</>;
  if (state === "empty") return <>{empty}</>;
  return <PanelGroupedTable>{children}</PanelGroupedTable>;
}

/** Accessible result container for either a list/grid or inline text presentation.
 * The caller owns row identity, layout CSS and any pending placeholders. */
export function CollectionItems({ as: Element = "ul", label, pending, className, children }: {
  as?: "ul" | "p"; label: string; pending: boolean; className: string; children: ReactNode;
}) {
  return <>
    {pending && <SkeletonStatus label={`Loading ${label.toLowerCase()}`} />}
    <Element className={className} aria-label={label} aria-busy={pending}>{children}</Element>
  </>;
}
