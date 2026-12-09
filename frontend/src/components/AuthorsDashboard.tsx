import { useAuth } from "./AuthContext";
import { MutationCheckpoints } from "../application/mutationCheckpoints";
import { invalidateQueries } from "../application/queryInvalidation";
import { isCurrentAccountScope } from "../application/accountScope";
import { useLayoutEffect, useRef, useState, type FormEvent } from "react";
import {
  createAdminAuthor,
  beginAuthorMutation,
  authorDirectory,
  authorRecord,
  deleteAdminAuthor,
  adminAuthorsQuery,
  updateAdminAuthor,
  prepareAuthorAvatar,
  uploadPreparedAuthorAvatar,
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
import { useSharedQuery } from "../hooks/useSharedQuery";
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
  savedMetadata?: { key: string; author: AuthorRecord };
  requiresReview?: boolean;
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
  const { saving, beginSaving, endSaving } = usePanelSubmission();
  const { scope } = useAuth();
  const presentation = useRef(false);
  useLayoutEffect(() => { presentation.current = active; return () => { presentation.current = false; }; }, [active]);
  const [error, setError] = useState("");
  const owner = adminAuthorsQuery(scope);
  const list = useSharedQuery(owner, active && !directAuthor);
  const authors = list.data ?? [];
  const loading = list.loading || (list.data === undefined && list.error === undefined);
  const loadError = list.error === undefined ? "" : list.error instanceof Error ? list.error.message : "Couldn’t load authors.";
  const [filter, setFilter] = useState("");
  const [editing, setEditing] = useState<EditorDraft | undefined>(() => directAuthor ? draftFromAuthor(directAuthor) : undefined);
  const [confirmDelete, setConfirmDelete] = useState(false);

  function publishAuthor(saved: AuthorRecord) {
    owner.update(current => {
      // An individual edit is not a complete catalogue snapshot.
      if (!current) return current;
      const next = current.some(entry => entry.id === saved.id)
        ? current.map(entry => entry.id === saved.id ? saved : entry)
        : [...current, saved];
      return next.sort((a, b) => a.name.localeCompare(b.name));
    });
  }

  async function saveAuthor(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editing || editing.requiresReview || saving || !editing.name.trim()) return;
    if (!isCurrentAccountScope(scope) || !beginSaving()) return;
    const payload = { name: editing.name.trim(), bio: editing.bio, bio_quote: editing.bio_quote };
    const key = JSON.stringify(payload);
    const alreadySaved = editing.savedMetadata?.key === key ? editing.savedMetadata.author : undefined;
    const lease = beginAuthorMutation(scope, [alreadySaved ? authorRecord(alreadySaved.id) : authorDirectory()]);
    if (!lease) { endSaving(); setError("Another author change is in progress."); return; }
    setError("");
    const checkpoints = new MutationCheckpoints(scope);
    const invalidate = () => invalidateQueries(scope, "authors");
    try {
      let saved = alreadySaved ?? await checkpoints.stage(
        "author metadata", () => editing.id ? updateAdminAuthor(editing.id, payload) : createAdminAuthor(payload),
        author => {
          // Retain identity and authored payload before publishing other projections.
          setEditing({ ...editing, id: author.id, avatar_img_url: author.avatar_img_url, savedMetadata: { key, author } });
          if (!lease.replace([authorRecord(author.id)])) throw new Error("Author identity could not be retained.");
          publishAuthor(author);
        }, invalidate,
      );
      if (editing.pendingAvatar) {
        const body = await prepareAuthorAvatar(editing.pendingAvatar);
        const author = saved;
        saved = await checkpoints.stage("author avatar", async () => ({ ...author, avatar_img_url: await uploadPreparedAuthorAvatar(author.id, body) }), next => {
          setEditing({ ...editing, id: next.id, avatar_img_url: next.avatar_img_url, pendingAvatar: undefined, savedMetadata: { key, author: next } });
          publishAuthor(next);
        }, invalidate);
      }
      if (!isCurrentAccountScope(scope)) return;
      setEditing(undefined);
      setConfirmDelete(false);
      if (directAuthor && presentation.current) { onAuthorSaved?.(saved); onBack(); }
    } catch (cause) {
      if (isCurrentAccountScope(scope)) {
        if (checkpoints.requiresReview) setEditing(current => current && ({ ...current, requiresReview: true }));
        setError(checkpoints.issue(cause, "Couldn’t save author.") + (checkpoints.requiresReview ? " Return to Authors or Search and review the saved record." : ""));
      }
    } finally {
      try { lease.release(); } finally { endSaving(); }
    }
  }

  async function handleAvatarSelect(file: File) {
    if (!editing || editing.requiresReview) return;
    if (!editing.id) {
      setEditing((current) => (current ? { ...current, pendingAvatar: file } : current));
      return;
    }
    if (!isCurrentAccountScope(scope) || !beginSaving()) return;
    const lease = beginAuthorMutation(scope, [authorRecord(editing.id)]);
    if (!lease) { endSaving(); setError("Another author change is in progress."); return; }
    setError("");
    const checkpoints = new MutationCheckpoints(scope);
    try {
      const id = editing.id;
      const body = await prepareAuthorAvatar(file);
      await checkpoints.stage("author avatar", () => uploadPreparedAuthorAvatar(id, body), avatarPath => {
        setEditing(current => current && ({ ...current, avatar_img_url: avatarPath, pendingAvatar: undefined,
          savedMetadata: current.savedMetadata && { ...current.savedMetadata, author: { ...current.savedMetadata.author, avatar_img_url: avatarPath } } }));
        owner.update(current => current?.map(entry => entry.id === id ? { ...entry, avatar_img_url: avatarPath } : entry));
      }, () => invalidateQueries(scope, "authors"));
    } catch (cause) {
      if (isCurrentAccountScope(scope)) {
        if (checkpoints.requiresReview) setEditing(current => current && ({ ...current, requiresReview: true }));
        setError(checkpoints.issue(cause, "Couldn’t upload avatar."));
      }
    } finally {
      try { lease.release(); } finally { endSaving(); }
    }
  }

  async function removeAuthor() {
    if (!editing?.id || editing.requiresReview || saving) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    if (!isCurrentAccountScope(scope) || !beginSaving()) return;
    const lease = beginAuthorMutation(scope, [authorRecord(editing.id)]);
    if (!lease) { endSaving(); setError("Another author change is in progress."); return; }
    setError("");
    try {
      await deleteAdminAuthor(editing.id);
      if (!isCurrentAccountScope(scope)) return;
      owner.update((current) => current?.filter((entry) => entry.id !== editing.id));
      setEditing(undefined);
      setConfirmDelete(false);
      if (directAuthor && presentation.current) onBack();
    } catch (cause) {
      if (isCurrentAccountScope(scope)) setError(cause instanceof Error ? cause.message : "Couldn’t delete author.");
    } finally {
      try { lease.release(); } finally { endSaving(); }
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
              disabled={saving || editing.requiresReview || !editing.name.trim()}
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
              disabled={saving || editing.requiresReview}
              onSelect={(file) => void handleAvatarSelect(file)}
            />
          </div>
          <PanelFormFieldset disabled={saving || editing.requiresReview}>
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
                disabled={saving || editing.requiresReview}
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
        ) : !visibleAuthors.length ? !error && !loadError && (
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
      {(error || loadError) && <PanelIssue key={error || loadError} message={error || loadError} dismissible={Boolean(error)} onDismiss={error ? () => setError("") : undefined} action={!error && <button type="button" onClick={() => void owner.refresh()}>Retry</button>} />}
    </PanelSurface>
  );
}
