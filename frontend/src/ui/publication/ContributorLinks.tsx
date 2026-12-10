import { Fragment } from "react";

export function ContributorLinks({ names, className, onSelect, onPreview, onEndPreview }: {
  names: readonly string[];
  className?: string;
  onSelect: (name: string) => void;
  onPreview?: (name: string) => void;
  onEndPreview?: () => void;
}) {
  return <>{names.map((name, index) => (
    <Fragment key={name}>
      {index > 0 && ", "}
      <button type="button" className={className} onClick={() => onSelect(name)}
        onPointerEnter={onPreview ? event => { if (event.pointerType !== "touch") onPreview(name); } : undefined}
        onPointerLeave={onEndPreview}>{name}</button>
    </Fragment>
  ))}</>;
}
