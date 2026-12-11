import { PdfCover } from "./PdfCover";
import { readingRangeLength } from "../../../shared/readingRange.mjs";
import type { ReactNode } from "react";
import type { LogicalFileAssociation } from "../application/catalogueProjection";
import type { LibraryPdf } from "../domain/catalogue";
import { publicationCoverSources, publicationPresentation } from "../utils/filePresentation";
import { PublicationTableRow } from "../ui/publication";

type Association = LogicalFileAssociation;
type FileLocation = Pick<LibraryPdf, "sourceId" | "path">;

// eslint-disable-next-line react-refresh/only-export-components
export function libraryFileMatches(file: FileLocation, associations: readonly Association[], filter: string) {
  const query = filter.trim().toLocaleLowerCase();
  return file.path.toLocaleLowerCase().includes(query) || associations.some(({ source, file }) =>
    [source.title, file.title, ...(file.authors ?? source.authors), ...(file.translators ?? source.translators ?? []), ...(file.editors ?? source.editors ?? [])].filter(Boolean).join(" ").toLocaleLowerCase().includes(query));
}

export function LibraryFileRow({ file, associations, actions, selected, disabled, onClick, physical = false }: {
  file: FileLocation;
  associations: readonly Association[];
  actions?: ReactNode;
  selected?: boolean;
  disabled?: boolean;
  onClick?: () => void;
  physical?: boolean;
}) {
  const filename = file.path.split("/").at(-1) ?? file.path;
  const linked = associations.length === 1 ? associations[0] : undefined;
  const publication = linked ? publicationPresentation(linked.source, linked.file) : undefined;
  const title = physical ? filename : publication?.title ?? (associations.length ? [...new Set(associations.map(value => value.source.title))].join(" / ") : filename);
  const extent = linked && readingRangeLength(linked.file.pageRange);
  const subtitle = physical ? undefined : associations.length > 1 ? `${associations.length} reading associations` : linked && publication ? <>
    {[publication.subtitle, linked.file.editionLabel].filter(Boolean).join(" · ") || (extent === undefined ? undefined : `${extent} pages`)}
    {publication.authors.length > 0 && <span className="profile-library__file-authors">{publication.authors.join(", ")}</span>}
  </> : undefined;
  return <PublicationTableRow Cover={PdfCover} variant="library" cover={publicationCoverSources(linked?.file.coverUrl, linked?.source.coverUrl)} title={title} subtitle={subtitle} actions={actions} disabled={disabled} aria-pressed={selected} onClick={onClick} />;
}
