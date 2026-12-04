import { useEffect, useState, type FormEvent } from "react";
import {
  createAdminAuthor,
  deleteAdminAuthor,
  listAdminAuthors,
  updateAdminAuthor,
  uploadAuthorAvatar,
  type AuthorRecord,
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
  PanelNavButton,
  PanelSurface,
  PanelTableCell,
} from "../ui/panel";
import { resolveApiUrl } from "../utils/APIClient";
import { AppIcon } from "./AppIcon";
import { usePersonalLibrary } from "./PersonalLibraryContext";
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

function draftFromAuthor(author: AuthorRecord): EditorDraft {
  return {
    id: author.id,
    name: author.name,
    bio: author.bio || "",
    bio_quote: author.bio_quote || "",
    avatar_img_url: author.avatar_img_url,
  };
}

export function AuthorsDashboard({ active, onBack }: { active: boolean; onBack: () => void }) {
  const { library } = usePersonalLibrary();
  const [authors, setAuthors] = useState<AuthorRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState("");
  const [editing, setEditing] = useState<EditorDraft>();
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    void (async () => {
      setLoading(true);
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
  }, [active]);

  async function saveAuthor(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editing || saving || !editing.name.trim()) return;
    setSaving(true);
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
        saved = { ...saved, avatar_img_url: `${avatarPath}?v=${Date.now()}` };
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
      void library.loadCatalogue();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Couldn’t save author.");
    } finally {
      setSaving(false);
    }
  }

  async function handleAvatarSelect(file: File) {
    if (!editing) return;
    if (!editing.id) {
      setEditing((current) => (current ? { ...current, pendingAvatar: file } : current));
      return;
    }
    setSaving(true);
    setError("");
    try {
      const avatarPath = await uploadAuthorAvatar(editing.id, file);
      const bustedUrl = `${avatarPath}?v=${Date.now()}`;
      setEditing((current) => (current ? { ...current, avatar_img_url: bustedUrl } : current));
      setAuthors((current) =>
        current.map((entry) => (entry.id === editing.id ? { ...entry, avatar_img_url: bustedUrl } : entry)),
      );
      void library.loadCatalogue();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Couldn’t upload avatar.");
    } finally {
      setSaving(false);
    }
  }

  async function removeAuthor() {
    if (!editing?.id || saving) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setSaving(true);
    setError("");
    try {
      await deleteAdminAuthor(editing.id);
      setAuthors((current) => current.filter((entry) => entry.id !== editing.id));
      setEditing(undefined);
      setConfirmDelete(false);
      void library.loadCatalogue();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Couldn’t delete author.");
    } finally {
      setSaving(false);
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
              aria-label="Back to Authors"
              title="Back to Authors"
              onClick={() => {
                setEditing(undefined);
                setConfirmDelete(false);
                setError("");
              }}
            />
          }
          title={editing.id ? editing.name || "Edit Author" : "New Author"}
          trailing={
            <PanelButton
              type="submit"
              variant="icon"
              bordered
              icon="check"
              iconSize={20}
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
              title={avatarSource ? "Change avatar" : "Upload avatar"}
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
          {error && <p role="alert" className="authors-dashboard__error">{error}</p>}
          {saving && <output className="authors-dashboard__status" aria-live="polite">Saving…</output>}
        </PanelBody>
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
        leading={<PanelNavButton direction="back" aria-label="Back to Profile" title="Back to Profile" onClick={onBack} />}
        title="Authors"
        trailing={
          <PanelButton
            variant="icon"
            bordered
            icon="plus"
            aria-label="Add author"
            title="Add author"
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
          aria-label="Filter authors"
          placeholder="Filter authors…"
          value={filter}
          onChange={(event) => setFilter(event.currentTarget.value)}
        />
        {error && <p role="alert" className="authors-dashboard__error">{error}</p>}
        {loading && !authors.length ? (
          <PanelTableSkeleton label="Loading authors" avatarClassName="authors-dashboard__row-avatar" rowClassName="authors-dashboard__row" trailing />
        ) : !visibleAuthors.length ? (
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
    </PanelSurface>
  );
}
