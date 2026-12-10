import { Fragment } from "react";
import { ContributorLinks } from "./ContributorLinks";
import "./PublicationBibliography.css";

/** Display-only bibliography; tag labels and navigation are supplied by the feature. */
export function PublicationBibliography({ authors, tags, onAuthorSelect, onTagSelect, onAuthorPreview, onAuthorPreviewEnd }: {
  authors: readonly string[]; tags: readonly { id: string; label: string }[];
  onAuthorSelect: (name: string) => void; onTagSelect: (label: string) => void;
  onAuthorPreview?: (name: string) => void; onAuthorPreviewEnd?: () => void;
}) {
  if (!authors.length && !tags.length) return null;
  return <div className="detail-action-metadata">
    {authors.length > 0 && <div className="detail-action-authors">
      <ContributorLinks names={authors} className="detail-action-author" onSelect={onAuthorSelect} onPreview={onAuthorPreview} onEndPreview={onAuthorPreviewEnd} />
    </div>}
    {tags.length > 0 && <div className="detail-action-tags">
      {tags.map(({ id, label }, index) => <Fragment key={id}>
        {index > 0 && ", "}
        <button type="button" className="detail-action-tag" onClick={() => onTagSelect(label)}>{label}</button>
      </Fragment>)}
    </div>}
  </div>;
}
