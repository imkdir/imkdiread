import { PdfCover } from "./PdfCover";
import { CollectionEmpty, CollectionResults, CollectionSearch } from "../ui/collection";
import { itemKey } from "../domain/fileAssociations";
import type { CatalogueWork } from "../application/catalogueRecords";
import type { LibraryPdf, CatalogueFile } from "../domain/catalogue";
import { catalogueAssociationIndex } from "../application/catalogueProjection";
import { publicationPresentation, publicationCoverSources } from "../utils/filePresentation";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { personalBookLink, personalLibraryQueues, hasPriorFileRecords } from "../services/personalLibrary";
import { LibraryWorkPicker } from "./detail/LibraryWorkPicker";
import { AppIcon } from "../ui/icon";
import {
  PanelBody,
  PanelButton,
  PanelFooter,
  PanelGroupedTable,
  PanelHeader,
  PanelIssue,
  PanelNavButton,
  PanelPlaceholderCell,
  PanelSurface,
  PanelTableCell,
  PanelTableCellAction,
  PanelTableSkeleton,
} from "../ui/panel";
import { PdfArtwork } from "../ui/artwork";
import { ConfirmAction } from "../ui/panel/PanelConfirmation";
import { PublicationTableRow, publicationTableCoverClass } from "../ui/publication";
import { usePersonalLibrary } from "./PersonalLibraryContext";
import "./ProfileLibrary.css";
import { LibraryFileRow, libraryFileMatches } from "./LibraryFileRow";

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
  const { available, unavailable, waiting } = personalLibraryQueues(snapshot);
  const [selected, setSelected] = useState<{ source?: CatalogueWork; file: LibraryPdf }>();
  const [filter, setFilter] = useState("");
  const [chooseAssociation, setChooseAssociation] = useState<string>();
  const byPath = new Map<string, { source: CatalogueWork; file: CatalogueFile }>();
  const associationsByPath = catalogueAssociationIndex(snapshot.catalogue).logicalByLocator;
  for (const work of snapshot.catalogue) for (const file of work.files) {
    const key = itemKey(file.sourceId, file.path);
    if (!byPath.has(key) || work.catalogueWorkId) byPath.set(key, { source: work, file });
  }
  const registered = new Map(snapshot.pdfFiles.map(file => [itemKey(file.sourceId, file.path), file]));
  const files = snapshot.items.filter(item => item.media === "pdf").sort((a,b) => a.path.localeCompare(b.path));
  const visible = files.filter(item => libraryFileMatches(item, associationsByPath.get(itemKey(item.sourceId, item.path)) ?? [], filter));
  const [showUnreachable, setShowUnreachable] = useState(false);
  const [showPriorRecords, setShowPriorRecords] = useState(false);
  const logicalFiles = catalogueAssociationIndex(snapshot.catalogue).logicalByFileId;
  const availablePaths = new Set(files.map(item => itemKey(item.sourceId, item.path)));
  const priorRecords = available.flatMap(source => source.files.filter(file => logicalFiles.has(file.fileId) &&
    availablePaths.has(itemKey(file.sourceId, file.path)) && hasPriorFileRecords(source, file, snapshot)).map(file => ({ source, file })));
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

  if (showPriorRecords) return <PanelSurface>
    <PanelHeader title="Prior local records" leading={<PanelNavButton direction="back" aria-label="Back to Library" onClick={() => setShowPriorRecords(false)} />} />
    <PanelBody gap="md">
      {priorRecords.length ? <PanelGroupedTable>{priorRecords.map(entry => <PanelTableCell key={`${entry.source.id}:${entry.file.associationId}`} layout="stack" icon="book-closed" title={entry.source.title}
        subtitle={`${entry.file.path.split("/").at(-1) ?? entry.file.path} · ${entry.file.pageRange.end === null ? `From page ${entry.file.pageRange.start}` : `Pages ${entry.file.pageRange.start}–${entry.file.pageRange.end}`}`}
        disclosure onClick={() => openAssociation(entry)} />)}</PanelGroupedTable> : <CollectionEmpty>No prior local records.</CollectionEmpty>}
    </PanelBody>
  </PanelSurface>;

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
          return <PublicationTableRow Cover={PdfCover} key={file.associationId} variant="library" cover={publicationCoverSources(file.coverUrl, source.coverUrl)} title={publication.title} subtitle={details}
            actions={<AppIcon name="chevron-forward" size={16} />} onClick={() => openAssociation(entry)} />;
        })}</PanelGroupedTable> : <CollectionEmpty>No associated Works.</CollectionEmpty>}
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
            title="Back"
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
      {discoveryError && <PanelIssue key={discoveryError} message={discoveryError} action={<PanelButton variant="text" onClick={() => library.retryDiscovery()}>Retry</PanelButton>} dismissible={false} />}
      <PanelBody gap="sm" className="profile-library__body">
        {waiting.length > 0 && (
          <p className="profile-library__notice" role="status">
            {new Set(waiting.flatMap(work => work.files.map(file => file.fileId))).size} files waiting for folder access.{" "}
            <PanelButton variant="text" size="sm" onClick={onOpenFolders}>
              Folders
            </PanelButton>
          </p>
        )}
        <CollectionSearch aria-label="Find in library" placeholder="Find in library…" value={filter} onValueChange={setFilter} />
        <CollectionResults state={visible.length > 0 ? "ready" : pending ? "loading" : "empty"}
          pending={<PanelTableSkeleton label="Loading library files" avatarClassName={publicationTableCoverClass("library")} trailing />}
          empty={!waiting.length && !discoveryError && <CollectionEmpty>{filter ? "No matching files." : "No files in your library yet."}</CollectionEmpty>}>
          {visible.map(item => {
          const key = itemKey(item.sourceId, item.path);
          const entry = byPath.get(key);
          const physical = registered.get(key);
          const associations = associationsByPath.get(key) ?? [];
          return <LibraryFileRow key={key} file={item} associations={associations} disabled={!physical && !entry}
            actions={(physical || entry) && <AppIcon name="chevron-forward" size={16} />} onClick={() => {
              if (associations.length === 1) openAssociation(associations[0]);
              else if (associations.length > 1) setChooseAssociation(key);
              else if (entry) setSelected(entry);
              else if (physical) setSelected({ file: physical });
            }} />;
        })}
        </CollectionResults>
      </PanelBody>
      {(unavailable.length > 0 || priorRecords.length > 0) && (
        <PanelFooter
          leading={unavailable.length > 0 && <PanelButton variant="borderless" size="sm" onClick={() => setShowUnreachable(true)}>Unreachable</PanelButton>}
          trailing={priorRecords.length > 0 && <PanelButton variant="borderless" size="sm" onClick={() => setShowPriorRecords(true)}>Prior local records</PanelButton>}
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
        leading={<PanelNavButton aria-label="Back to Library" title="Back" onClick={onBack} />}
        title="Unreachable"
      />
      {error && <PanelIssue message={error} onDismiss={() => setError("")} />}
      <PanelBody gap="sm">
        {!books.length ? <CollectionEmpty>No unreachable books.</CollectionEmpty> : <PanelGroupedTable className="profile-library__drafts">
          <PanelPlaceholderCell>These PDFs couldn’t be found in your Folders.</PanelPlaceholderCell>
          {books.map((book) => (
            <PanelTableCell
              key={book.id}
              icon={<PdfArtwork variant="angel" className="profile-library__draft-icon" />}
              title={book.title}
              actions={
                <ConfirmAction key={JSON.stringify([book.id, book.title, removing])}
                  title="Remove this Library entry?" message={`“${book.title}” will be removed from the Library. The original PDF won’t be deleted.`}
                  acceptLabel="Remove" onAccept={() => { if (!removing) void remove([book.id]); }}
                  trigger={props => <PanelTableCellAction {...props} icon="minus-circle" tone="danger" disabled={removing} aria-label={`Remove ${book.title}`} />} />
              }
            />
          ))}
        </PanelGroupedTable>}
      </PanelBody>
      {books.length > 1 && (
        <PanelFooter
          trailing={
            <ConfirmAction key={JSON.stringify([books.map(({ id }) => id).sort(), removing])}
              title={`Clear all ${books.length} unreachable entries?`}
              message="These entries will be removed from the Library. The original PDFs won’t be deleted."
              acceptLabel="Clear all" onAccept={() => { if (!removing) void remove(books.map(({ id }) => id)); }}
              trigger={props => <PanelButton {...props} variant="borderless" size="sm" tone="danger" disabled={removing}>Clear all</PanelButton>} />
          }
        />
      )}
    </PanelSurface>
  );
}
