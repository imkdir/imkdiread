import type { ComponentPropsWithoutRef, ReactNode } from "react";
import { PanelGroupedTable } from "../panel";

type SearchProps = Omit<ComponentPropsWithoutRef<"input">, "type" | "value" | "onChange"> & {
  value: string;
  onValueChange: (value: string) => void;
};

/** Controlled native search field. Filtering, debouncing and retrieval belong to its caller. */
export function CollectionSearch({ value, onValueChange, className, ...props }: SearchProps) {
  return <input {...props} type="search" className={["reader-panel-search", className].filter(Boolean).join(" ")}
    value={value} onChange={event => onValueChange(event.currentTarget.value)} />;
}

export function CollectionEmpty({ children, announce = true }: {
  children: ReactNode; announce?: boolean;
}) {
  return <p className="plato-page-empty"
    role={announce ? "status" : undefined}>{children}</p>;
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
