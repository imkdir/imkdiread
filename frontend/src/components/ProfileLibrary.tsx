import { useState } from "react";
import { SearchResults } from "../pages/SearchResults";
import { catalogueSearchWork, type CatalogueWork } from "../services/personalCatalogue";
import { personalLibraryQueues, personalWorkProgress } from "../services/personalLibrary";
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
import { PdfArtwork } from "./PdfCover";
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
  const { available, unavailable, waiting } = personalLibraryQueues(snapshot);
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

  const openSearch = (query: string) => {
    window.dispatchEvent(new CustomEvent("open-search-drawer", { detail: { query } }));
  };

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
            {waiting.length} {waiting.length === 1 ? "book" : "books"} waiting for folder access.{" "}
            <PanelButton variant="text" size="sm" onClick={onOpenFolders}>
              Folders
            </PanelButton>
          </p>
        )}
        {(available.length > 0 || pending) && (
          <SearchResults
            works={available.map((work) => {
              const progress = personalWorkProgress(work, snapshot);
              return catalogueSearchWork(work, snapshot.preferences.workActivity[work.id], progress?.page, progress?.savedAt);
            })}
            prioritizeProgress
            pending={pending}
            label="Library books"
            inBookmark
            compact
            onOpen={onClose}
            onSearch={openSearch}
            onShelve={() => {}}
          />
        )}
        {!available.length && !waiting.length && !discoveryError && !pending && (
          <p className="plato-page-empty" role="status">No books in your library yet.</p>
        )}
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
