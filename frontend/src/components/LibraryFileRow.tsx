import type { ReactNode } from "react";
import { logicalFileAssociations, type LogicalFileAssociation, type CatalogueWork, type LibraryPdf } from "../services/personalCatalogue";
import { itemKey } from "../services/personalLibrary";
import { publicationCoverSources, publicationPresentation } from "../utils/filePresentation";
import { PanelTableCell } from "../ui/panel";
import { PdfCover } from "./PdfCover";
import "./ProfileLibrary.css";

type Association = LogicalFileAssociation;
type FileLocation = Pick<LibraryPdf, "sourceId" | "path">;

// The Library and its selection pages use the same physical-file identity and
// bibliographic projection. Only their trailing actions/selection state differ.
export function libraryAssociations(works: CatalogueWork[]) {
  const index = new Map<string, Association[]>();
  for (const associations of logicalFileAssociations(works).values()) for (const { source, file } of associations) {
    const key = itemKey(file.sourceId, file.path);
    const entries = index.get(key) ?? [];
    entries.push({ source, file });
    index.set(key, entries);
  }
  return index;
}

export function libraryFileMatches(file: FileLocation, associations: Association[], filter: string) {
  const query = filter.trim().toLocaleLowerCase();
  return file.path.toLocaleLowerCase().includes(query) || associations.some(({ source, file }) =>
    [source.title, file.title, ...(file.authors ?? source.authors), ...(file.translators ?? source.translators ?? []), ...(file.editors ?? source.editors ?? [])].filter(Boolean).join(" ").toLocaleLowerCase().includes(query));
}

export function LibraryFileRow({ file, associations, actions, selected, disabled, onClick, physical = false }: {
  file: FileLocation;
  associations: Association[];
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
  const subtitle = physical ? undefined : associations.length > 1 ? `${associations.length} reading associations` : linked && publication ? <>
    {[publication.subtitle, linked.file.editionLabel].filter(Boolean).join(" · ") || (linked.file.pageRange.end != null ? `${linked.file.pageRange.end - linked.file.pageRange.start + 1} pages` : undefined)}
    {publication.authors.length > 0 && <span className="profile-library__file-authors">{publication.authors.join(", ")}</span>}
  </> : undefined;
  return <PanelTableCell layout="stack" icon={<PdfCover className="profile-library__file-cover" {...publicationCoverSources(linked?.file.coverUrl, linked?.source.coverUrl)} />} title={title} subtitle={subtitle} actions={actions} disabled={disabled} aria-pressed={selected} onClick={onClick} />;
}
