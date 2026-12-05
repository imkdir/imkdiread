import { publicationPresentation } from "../utils/filePresentation";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { type LibraryPdf, type CatalogueFile, type CatalogueWork } from "../services/personalCatalogue";
import { itemKey, personalBookLink, personalLibraryQueues } from "../services/personalLibrary";
import { LibraryWorkPicker } from "./detail/LibraryWorkPicker";
import { AppIcon } from "./AppIcon";
import { PanelTableSkeleton } from "../ui/panel";
import {
  PanelBody,
  PanelButton,
  PanelFooter,
  PanelGroupedTable,
  PanelHeader,
  PanelNavButton,
  PanelPlaceholderCell,
  PanelSurface,
  PanelTableCell,
  PanelTableCellAction,
} from "../ui/panel";
import { PdfArtwork, PdfCover } from "./PdfCover";
import { usePersonalLibrary } from "./PersonalLibraryContext";
import "./ProfileLibrary.css";

export function ProfileLibrary({
  onBack,
  onOpenFolders,
  onClose,
}: {
  onBack: () => void;
  onOpenFolders: () => void;
  onClose: () => void;
}) {
  const { library, snapshot } = usePersonalLibrary();
  const navigate = useNavigate();
  const { unavailable, waiting } = personalLibraryQueues(snapshot);
  const [selected, setSelected] = useState<{ source?: CatalogueWork; file: LibraryPdf }>();
  const [filter, setFilter] = useState("");
  const [chooseAssociation, setChooseAssociation] = useState<string>();
  const byPath = new Map<string, { source: CatalogueWork; file: CatalogueFile }>();
  const associationsByPath = new Map<string, { source: CatalogueWork; file: CatalogueFile }[]>();
  for (const work of snapshot.catalogue) for (const file of work.files) {
    const key = itemKey(file.sourceId, file.path);
    if (!byPath.has(key) || work.catalogueWorkId) byPath.set(key, { source: work, file });
    if (work.catalogueWorkId) {
      const associations = associationsByPath.get(key) ?? [];
      associations.push({ source: work, file });
      associationsByPath.set(key, associations);
    }
  }
  const registered = new Map(snapshot.pdfFiles.map(file => [itemKey(file.sourceId, file.path), file]));
  const files = snapshot.items.filter(item => item.media === "pdf").sort((a,b) => a.path.localeCompare(b.path));
  const visible = files.filter(item => { const key = itemKey(item.sourceId, item.path); const query = filter.trim().toLocaleLowerCase(); return item.path.toLocaleLowerCase().includes(query) || (associationsByPath.get(key) ?? []).some(entry => [entry.source.title, entry.file.title, ...(entry.file.authors ?? entry.source.authors), ...(entry.file.translators ?? entry.source.translators ?? []), ...(entry.file.editors ?? entry.source.editors ?? [])].filter(Boolean).join(" ").toLocaleLowerCase().includes(query)); });
  const [showUnreachable, setShowUnreachable] = useState(false);
  const discoveryError = snapshot.discoveryError || snapshot.catalogueError;
  const pending = !snapshot.catalogueReady && !discoveryError;

  if (showUnreachable) {
    return (
      <UnreachableBooks
        books={unavailable}
        onRemove={(ids) => library.removeUnavailable(ids)}
        onBack={() => setShowUnreachable(false)}
      />
    );
  }

  function openAssociation(entry: { source: CatalogueWork; file: CatalogueFile }) {
    onClose();
    navigate(personalBookLink(entry.source.id, entry.file));
  }

  // A physical PDF may intentionally represent several Works or ranges. Do
  // not select an arbitrary association by iteration order in that case.
  if (chooseAssociation !== undefined) {
    const associations = associationsByPath.get(chooseAssociation) ?? [];
    return <PanelSurface>
      <PanelHeader title="Choose Work" leading={<PanelNavButton direction="back" aria-label="Back to Library" onClick={() => setChooseAssociation(undefined)} />} />
      <PanelBody gap="md">
        {associations.length ? <PanelGroupedTable>{associations.map(entry => {
          const { file, source } = entry;
          const publication = publicationPresentation(source, file);
          const details = [publication.subtitle, file.editionLabel,
            file.pageRange.end == null ? `From page ${file.pageRange.start}` : `Pages ${file.pageRange.start}–${file.pageRange.end}`].filter(Boolean).join(" · ");
          return <PanelTableCell key={file.associationId} icon={<PdfCover className="profile-library__file-cover" source={file.coverUrl || source.coverUrl} fallback={file.coverUrl ? source.coverUrl : undefined} />} title={publication.title} subtitle={details} layout="stack"
            actions={<AppIcon name="chevron-forward" size={16} />} onClick={() => openAssociation(entry)} />;
        })}</PanelGroupedTable> : <p className="plato-page-empty" role="status">No associated Works.</p>}
      </PanelBody>
    </PanelSurface>;
  }

  if (selected) return <LibraryWorkPicker source={selected.source} file={selected.file} active onBack={() => setSelected(undefined)} onOpenReader={onClose} />;

  return (
    <PanelSurface className="profile-library">
      <PanelHeader
        leading={
          <PanelNavButton
            direction="back"
            aria-label="Back to Profile"
            title="Back to Profile"
            onClick={onBack}
          />
        }
        title="Library"
        trailing={
          <PanelButton
            variant="icon"
            bordered
            icon="folder"
            aria-label="Folders"
            title="Folders"
            onClick={onOpenFolders}
          />
        }
      />
      <PanelBody gap="sm" className="profile-library__body">
        {discoveryError && (
          <p className="profile-library__notice" role="alert">
            {discoveryError}{" "}
            <PanelButton variant="text" size="sm" onClick={() => library.retryDiscovery()}>
              Retry
            </PanelButton>
          </p>
        )}
        {waiting.length > 0 && (
          <p className="profile-library__notice" role="status">
            {new Set(waiting.flatMap(work => work.files.map(file => file.fileId))).size} files waiting for folder access.{" "}
            <PanelButton variant="text" size="sm" onClick={onOpenFolders}>
              Folders
            </PanelButton>
          </p>
        )}
        <input type="search" className="reader-panel-search" aria-label="Filter library files" placeholder="Filter files…" value={filter} onChange={event => setFilter(event.currentTarget.value)} />
        {visible.length > 0 ? <PanelGroupedTable>{visible.map(item => {
          const key = itemKey(item.sourceId, item.path);
          const entry = byPath.get(key);
          const physical = registered.get(key);
          const filename = item.path.split("/").at(-1) ?? item.path;
          const associations = associationsByPath.get(key) ?? [];
          const linked = associations.length === 1 ? associations[0] : undefined;
          const publication = linked ? publicationPresentation(linked.source, linked.file) : undefined;
          return <PanelTableCell key={key} layout="stack" icon={<PdfCover className="profile-library__file-cover" source={linked?.file.coverUrl || linked?.source.coverUrl} fallback={linked?.file.coverUrl ? linked.source.coverUrl : undefined} />} title={publication?.title ?? (associations.length ? [...new Set(associations.map(value => value.source.title))].join(" / ") : filename)}
            subtitle={associations.length > 1 ? `${associations.length} reading associations` : linked && publication ? <>{[publication.subtitle, linked.file.editionLabel].filter(Boolean).join(" · ") || (linked.file.pageRange.end != null ? `${linked.file.pageRange.end - linked.file.pageRange.start + 1} pages` : undefined)}{publication.authors.length > 0 && <span className="profile-library__file-authors">{publication.authors.join(", ")}</span>}</> : undefined} disabled={!physical && !entry}
            actions={(physical || entry) && <AppIcon name="chevron-forward" size={16} />} onClick={() => {
              if (associations.length === 1) openAssociation(associations[0]);
              else if (associations.length > 1) setChooseAssociation(key);
              else if (entry) setSelected(entry);
              else if (physical) setSelected({ file: physical });
            }} />;
        })}</PanelGroupedTable> : pending ? <PanelTableSkeleton label="Loading library files" avatarClassName="profile-library__file-cover" trailing /> : !waiting.length && !discoveryError && <p className="plato-page-empty" role="status">{filter ? "No matching files." : "No files in your library yet."}</p>}
      </PanelBody>
      {unavailable.length > 0 && (
        <PanelFooter
          leading={
            <PanelButton variant="borderless" size="sm" onClick={() => setShowUnreachable(true)}>
              Unreachable
            </PanelButton>
          }
        />
      )}
    </PanelSurface>
  );
}

function UnreachableBooks({
  books,
  onRemove,
  onBack,
}: {
  books: CatalogueWork[];
  onRemove: (ids: string[]) => Promise<void>;
  onBack: () => void;
}) {
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState("");

  async function remove(ids: string[]) {
    setRemoving(true);
    setError("");
    try {
      await onRemove(ids);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Couldn’t remove item.");
    } finally {
      setRemoving(false);
    }
  }

  return (
    <PanelSurface className="profile-library">
      <PanelHeader
        leading={<PanelNavButton aria-label="Back to Library" title="Back to Library" onClick={onBack} />}
        title="Unreachable"
      />
      <PanelBody gap="sm">
        {!books.length ? <p className="plato-page-empty" role="status">No unreachable books.</p> : <PanelGroupedTable className="profile-library__drafts">
          <PanelPlaceholderCell>These PDFs couldn’t be found in your Folders.</PanelPlaceholderCell>
          {books.map((book) => (
            <PanelTableCell
              key={book.id}
              icon={<PdfArtwork variant="angel" className="profile-library__draft-icon" />}
              title={book.title}
              actions={
                <PanelTableCellAction
                  icon="minus-circle"
                  tone="danger"
                  disabled={removing}
                  aria-label={`Remove ${book.title}`}
                  onClick={() => {
                    if (window.confirm("Remove this item?")) void remove([book.id]);
                  }}
                />
              }
            />
          ))}
        </PanelGroupedTable>}
        {error && (
          <p className="profile-library__draft-error" role="alert">
            {error}
          </p>
        )}
      </PanelBody>
      {books.length > 1 && (
        <PanelFooter
          trailing={
            <PanelButton
              variant="borderless"
              size="sm"
              tone="danger"
              disabled={removing}
              onClick={() => {
                if (window.confirm(`Clear all ${books.length} items?`)) {
                  void remove(books.map(({ id }) => id));
                }
              }}
            >
              Clear all
            </PanelButton>
          }
        />
      )}
    </PanelSurface>
  );
}
