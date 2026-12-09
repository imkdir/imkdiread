import { useEffect, useState, type FormEvent } from "react";
import {
  createAdminAuthor,
  deleteAdminAuthor,
  listAdminAuthors,
  updateAdminAuthor,
  uploadAuthorAvatar,
  type AuthorRecord,
  type AuthorArtwork,
} from "../services/authorsService";
import {
  PanelTableSkeleton,
  PanelAutoGrowTextarea,
  PanelBody,
  PanelButton,
  PanelFooter,
  PanelFormField,
  PanelFormFieldset,
  PanelGroupedTable,
  PanelHeader,
  PanelImageUpload,
  PanelIssue,
  PanelNavButton,
  usePanelSubmission,
  PanelSurface,
  PanelTableCell,
} from "../ui/panel";
import { resolveApiUrl } from "../utils/APIClient";
import { AppIcon } from "./AppIcon";
import "./AuthorsDashboard.css";

type EditorDraft = {
  id?: number;
  name: string;
  bio: string;
  bio_quote: string;
  avatar_img_url: string | null;
  pendingAvatar?: File;
};

function emptyDraft(): EditorDraft {
  return { name: "", bio: "", bio_quote: "", avatar_img_url: null };
}

function draftFromAuthor(author: AuthorArtwork): EditorDraft {
  return {
    id: author.id,
    name: author.name,
    bio: author.bio || "",
    bio_quote: author.bio_quote || "",
    avatar_img_url: author.avatar_img_url,
  };
}

export function AuthorsDashboard({ active, onBack, directAuthor, onAuthorSaved }: { active: boolean; onBack: () => void; directAuthor?: AuthorArtwork; onAuthorSaved?: (author: AuthorRecord) => void }) {
  const [authors, setAuthors] = useState<AuthorRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const { saving, beginSaving, endSaving } = usePanelSubmission();
  const [error, setError] = useState("");
  const [filter, setFilter] = useState("");
  const [editing, setEditing] = useState<EditorDraft | undefined>(() => directAuthor ? draftFromAuthor(directAuthor) : undefined);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (!active || directAuthor) return;
    const controller = new AbortController();
    void (async () => {
      setLoading(true);
      setError("");
      try {
        const list = await listAdminAuthors(controller.signal);
        if (!controller.signal.aborted) {
          setAuthors(list);
          setError("");
        }
      } catch (cause) {
        if (!controller.signal.aborted) {
          setError(cause instanceof Error ? cause.message : "Couldn’t load authors.");
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();
    return () => controller.abort();
  }, [active, directAuthor, attempt]);

  async function saveAuthor(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editing || saving || !editing.name.trim()) return;
    if (!beginSaving()) return;
    setError("");
    try {
      const payload = {
        name: editing.name.trim(),
        bio: editing.bio,
        bio_quote: editing.bio_quote,
      };
      let saved = editing.id
        ? await updateAdminAuthor(editing.id, payload)
        : await createAdminAuthor(payload);
      if (editing.pendingAvatar) {
        const avatarPath = await uploadAuthorAvatar(saved.id, editing.pendingAvatar);
        saved = { ...saved, avatar_img_url: avatarPath };
      }
      setAuthors((current) => {
        const exists = current.some((entry) => entry.id === saved.id);
        const next = exists
          ? current.map((entry) => (entry.id === saved.id ? saved : entry))
          : [...current, saved];
        return next.sort((a, b) => a.name.localeCompare(b.name));
      });
      setEditing(undefined);
      setConfirmDelete(false);
      if (directAuthor) { onAuthorSaved?.(saved); onBack(); }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Couldn’t save author.");
    } finally {
      endSaving();
    }
  }

  async function handleAvatarSelect(file: File) {
    if (!editing) return;
    if (!editing.id) {
      setEditing((current) => (current ? { ...current, pendingAvatar: file } : current));
      return;
    }
    if (!beginSaving()) return;
    setError("");
    try {
      const avatarPath = await uploadAuthorAvatar(editing.id, file);
      setEditing((current) => (current ? { ...current, avatar_img_url: avatarPath } : current));
      setAuthors((current) =>
        current.map((entry) => (entry.id === editing.id ? { ...entry, avatar_img_url: avatarPath } : entry)),
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Couldn’t upload avatar.");
    } finally {
      endSaving();
    }
  }

  async function removeAuthor() {
    if (!editing?.id || saving) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    if (!beginSaving()) return;
    setError("");
    try {
      await deleteAdminAuthor(editing.id);
      setAuthors((current) => current.filter((entry) => entry.id !== editing.id));
      setEditing(undefined);
      setConfirmDelete(false);
      if (directAuthor) onBack();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Couldn’t delete author.");
    } finally {
      endSaving();
    }
  }

  if (editing) {
    const avatarSource = editing.pendingAvatar ?? (editing.avatar_img_url ? resolveApiUrl(editing.avatar_img_url) : undefined);
    return (
      <PanelSurface as="form" className="authors-dashboard" onSubmit={(event) => void saveAuthor(event)}>
        <PanelHeader
          leading={
            <PanelNavButton
              direction="back"
              aria-label={directAuthor ? "Back to Search" : "Back to Authors"}
              title="Back"
              disabled={saving}
              onClick={() => {
                if (directAuthor) { onBack(); return; }
                setEditing(undefined);
                setConfirmDelete(false);
                setError("");
              }}
            />
          }
          title={editing.id ? editing.name || "Edit Author" : "New Author"}
          trailing={
            <PanelNavButton
              direction="save"
              type="submit"
              loading={saving}
              aria-label="Save author"
              title="Save"
              disabled={saving || !editing.name.trim()}
            />
          }
        />
        <PanelBody gap="md" className="plato-form-body">
          <div className="authors-dashboard__avatar-wrap">
            <PanelImageUpload
              shape="circle"
              source={avatarSource}
              accept="image/png,image/jpeg,image/webp"
              placeholderIcon="users"
              placeholderSize={32}
              aria-label={avatarSource ? "Change avatar" : "Upload avatar"}
              title={avatarSource ? "Replace" : "Upload"}
              disabled={saving}
              onSelect={(file) => void handleAvatarSelect(file)}
            />
          </div>
          <PanelFormFieldset disabled={saving}>
            <PanelFormField label="Name">
              <input
                required
                value={editing.name}
                onChange={(event) => setEditing({ ...editing, name: event.currentTarget.value })}
              />
            </PanelFormField>
            <PanelFormField label="Bio">
              <PanelAutoGrowTextarea
                value={editing.bio}
                onChange={(event) => setEditing({ ...editing, bio: event.currentTarget.value })}
              />
            </PanelFormField>
            <PanelFormField label="Quote">
              <PanelAutoGrowTextarea
                value={editing.bio_quote}
                onChange={(event) => setEditing({ ...editing, bio_quote: event.currentTarget.value })}
              />
            </PanelFormField>
          </PanelFormFieldset>
        </PanelBody>
        {error && <PanelIssue key={error} message={error} onDismiss={() => setError("")} />}
        {editing.id && (
          <PanelFooter
            trailing={
              <PanelButton
                variant="borderless"
                tone="danger"
                disabled={saving}
                onClick={() => void removeAuthor()}
                onBlur={() => setConfirmDelete(false)}
              >
                {confirmDelete ? "Confirm" : "Delete"}
              </PanelButton>
            }
          />
        )}
      </PanelSurface>
    );
  }

  const normalizedFilter = filter.trim().toLowerCase();
  const visibleAuthors = normalizedFilter
    ? authors.filter(
        (author) =>
          author.name.toLowerCase().includes(normalizedFilter) ||
          (author.bio ?? "").toLowerCase().includes(normalizedFilter),
      )
    : authors;

  return (
    <PanelSurface className="authors-dashboard">
      <PanelHeader
        leading={<PanelNavButton direction="back" aria-label="Back to Profile" title="Back" onClick={onBack} />}
        title="Authors"
        trailing={
          <PanelButton
            variant="icon"
            bordered
            icon="plus"
            aria-label="Add author"
            title="Add"
            onClick={() => {
              setError("");
              setConfirmDelete(false);
              setEditing(emptyDraft());
            }}
          />
        }
      />
      <PanelBody gap="md">
        <input
          type="search"
          className="reader-panel-search"
          aria-label="Find in authors"
          placeholder="Find in authors…"
          value={filter}
          onChange={(event) => setFilter(event.currentTarget.value)}
        />
        {loading && !authors.length ? (
          <PanelTableSkeleton label="Loading authors" avatarClassName="authors-dashboard__row-avatar" rowClassName="authors-dashboard__row" trailing />
        ) : !visibleAuthors.length ? !error && (
          <p className="authors-dashboard__status plato-page-empty" role="status">
            {normalizedFilter ? "No matching authors." : "No authors yet."}
          </p>
        ) : (
          <PanelGroupedTable>
            {visibleAuthors.map((author) => (
              <PanelTableCell
                key={author.id}
                layout="inline"
                className="authors-dashboard__row"
                title={author.name}
                subtitle={author.works_count ? `${author.works_count}` : undefined}
                icon={
                  author.avatar_img_url ? (
                    <img
                      src={resolveApiUrl(author.avatar_img_url)}
                      alt=""
                      className="authors-dashboard__row-avatar"
                    />
                  ) : (
                    <span className="authors-dashboard__row-avatar authors-dashboard__row-avatar--empty" aria-hidden="true">
                      <AppIcon name="users" size={14} />
                    </span>
                  )
                }
                onClick={() => {
                  setError("");
                  setConfirmDelete(false);
                  setEditing(draftFromAuthor(author));
                }}
              />
            ))}
          </PanelGroupedTable>
        )}
      </PanelBody>
      {error && <PanelIssue key={error} message={error} dismissible={false} action={<button type="button" onClick={() => setAttempt(value => value + 1)}>Retry</button>} />}
    </PanelSurface>
  );
}
