import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { request, resolveApiUrl } from "../utils/APIClient";
import { getApiErrorMessage, readJsonSafe } from "../utils/apiResponse";
import { canKeepFolder, sourceLabels, utcDay, type LibrarySource, type SourceKind } from "../services/personalLibrary";
import type { User } from "../types";
import { AppIcon } from "./AppIcon";
import { DropboxLocation } from "./DropboxLocation";
import { InboxDrawer } from "./InboxDrawer";
import { usePersonalLibrary } from "./PersonalLibraryContext";
import "./ProfileDrawer.css";

type ProfileSection = "profile" | "sources" | "messages";

interface Summary {
  username: string;
  avatarURL?: string;
  tagline?: string;
  readingDays: { day: string; count: number }[];
}

const sourceIcon = { local: "books-vertical", dropbox: "dropbox", vps: "settings" } as const;

function ReadingHeatmap({ server, personal }: { server: Summary["readingDays"]; personal: Record<string, number> }) {
  const totals = new Map(server.map(({ day, count }) => [day, count]));
  for (const [day, count] of Object.entries(personal)) {
    totals.set(day, (totals.get(day) ?? 0) + count);
  }
  const today = new Date();
  const first = new Date(today);
  first.setUTCDate(first.getUTCDate() - ((first.getUTCDay() + 6) % 7) - 15 * 7);
  let activeDays = 0;
  const cells = Array.from({ length: 16 * 7 }, (_, index) => {
    const date = new Date(first);
    date.setUTCDate(date.getUTCDate() + index);
    const key = utcDay(date);
    if (date > today) return <span key={key} />;
    const count = totals.get(key) ?? 0;
    if (count) activeDays++;
    return <span key={key} className="personal-heatmap__day" data-level={Math.min(4, count)}
      title={key + " · " + count + (count === 1 ? " reading session" : " reading sessions")} />;
  });
  return (
    <section className="personal-heatmap" aria-labelledby="profile-reading">
      <h3 id="profile-reading">Reading activity</h3>
      <p>{activeDays} active {activeDays === 1 ? "day" : "days"} in the last 16 weeks</p>
      <div className="personal-heatmap__grid" aria-hidden="true">{cells}</div>
    </section>
  );
}

export function ProfileDrawer({ user, isOpen, section, select, onClose, workId, unreadCount, onUnreadCountChange, onSignOut }: {
  user: User;
  isOpen: boolean;
  section: ProfileSection;
  select: (section: ProfileSection) => void;
  onClose: () => void;
  workId: string | null;
  unreadCount: number;
  onUnreadCountChange: (count: number) => void;
  onSignOut: () => void;
}) {
  const { library, snapshot: { preferences, dropbox } } = usePersonalLibrary();
  const onboarding = !preferences.setupComplete;
  const [summary, setSummary] = useState<Summary>();
  const [tagline, setTagline] = useState<string>();
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const active = isOpen && !onboarding && section === "profile";

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    async function load() {
      try {
        const response = await request("/api/profile/me/summary", { signal: controller.signal });
        const data = await readJsonSafe<Summary>(response);
        if (!response.ok || !data) throw new Error("Couldn’t load your profile.");
        if (!controller.signal.aborted) setSummary(data);
      } catch (cause) {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Couldn’t load your profile.");
      }
    }
    void load();
    return () => controller.abort();
  }, [active]);

  async function saveTagline(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (tagline === undefined || saving) return;
    setSaving(true);
    setError("");
    try {
      const response = await request("/api/profile/me/summary", {
        method: "PUT", body: JSON.stringify({ tagline }),
      });
      const data = await readJsonSafe<{ success?: boolean; error?: string }>(response);
      if (!response.ok || !data?.success) throw new Error(getApiErrorMessage(data, "Couldn’t save the tagline."));
      setSummary((current) => ({ username: user.username, readingDays: [], ...current, tagline: tagline.trim() }));
      setTagline(undefined);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Couldn’t save the tagline.");
    } finally {
      setSaving(false);
    }
  }

  async function saveAvatar(file?: File) {
    if (!file || saving) return;
    setSaving(true);
    setError("");
    try {
      const bitmap = await createImageBitmap(file);
      const canvas = document.createElement("canvas");
      try {
        const ratio = Math.min(1, 640 / Math.max(bitmap.width, bitmap.height));
        canvas.width = Math.max(1, Math.round(bitmap.width * ratio));
        canvas.height = Math.max(1, Math.round(bitmap.height * ratio));
        const context = canvas.getContext("2d");
        if (!context) throw new Error("Couldn’t process this image.");
        context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      } finally {
        bitmap.close();
      }
      const avatar = await new Promise<Blob>((resolve, reject) =>
        canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("Couldn’t process this image.")), "image/jpeg", 0.86));
      const form = new FormData();
      form.append("avatar", avatar, "avatar.jpg");
      const response = await request("/api/profile/avatar", { method: "POST", body: form });
      const data = await readJsonSafe<{ avatar_url?: string; error?: string }>(response);
      if (!response.ok || !data?.avatar_url) throw new Error(getApiErrorMessage(data, "Couldn’t save the avatar."));
      setSummary((current) => ({ username: user.username, readingDays: [], ...current, avatarURL: data.avatar_url }));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Couldn’t save the avatar.");
    } finally {
      setSaving(false);
    }
  }

  if (!onboarding && section === "messages") {
    return <InboxDrawer isOpen={isOpen} workId={workId} onClose={onClose} onBack={() => select("profile")}
      onUnreadCountChange={onUnreadCountChange} />;
  }
  if (onboarding || section === "sources") {
    return <Sources onboarding={onboarding} onBack={() => {
      if (onboarding) library.finishSetup();
      select("profile");
    }} onSignOut={onSignOut} />;
  }

  return (
    <section className="reader-panel-surface profile-drawer">
      <div className="profile-drawer__identity">
        <label className="profile-drawer__avatar" title="Change avatar">
          {summary?.avatarURL ? <img src={resolveApiUrl(summary.avatarURL)} alt="" /> : <AppIcon name="users" size={32} />}
          <input type="file" accept="image/png,image/jpeg,image/webp,image/gif"
            aria-label="Change avatar" disabled={saving} onChange={(event) => {
              void saveAvatar(event.currentTarget.files?.[0]);
              event.currentTarget.value = "";
            }} />
        </label>
        <h2>{summary?.username ?? user.username}</h2>
        {tagline === undefined ? (
          <button type="button" className="profile-drawer__tagline" onClick={() => setTagline(summary?.tagline ?? "")}
            aria-label="Edit tagline">{summary?.tagline || "Add a tagline"}</button>
        ) : (
          <form className="profile-drawer__tagline-form" onSubmit={saveTagline}>
            <input value={tagline} onChange={(event) => setTagline(event.currentTarget.value)} aria-label="Tagline"
              placeholder="Tagline" maxLength={320} />
            <button type="submit" disabled={saving || Array.from(tagline).length > 160}>Save</button>
            <button type="button" disabled={saving} onClick={() => setTagline(undefined)}>Cancel</button>
          </form>
        )}
      </div>
      <ReadingHeatmap server={summary?.readingDays ?? []} personal={preferences.activity} />
      <div className="profile-drawer__group">
        <button type="button" onClick={() => select("sources")}><AppIcon name="settings" size={18} /><span>Locations</span>
          <span className="profile-drawer__value">{preferences.sources.length + Number(Boolean(dropbox?.source))}</span></button>
        <button type="button" onClick={() => select("messages")}><AppIcon name="inbox" size={18} /><span>Messages</span>
          {unreadCount > 0 && <span className="profile-drawer__value">{unreadCount} unread</span>}</button>
      </div>
      <div className="profile-drawer__group">
        <Link to="/library" onClick={onClose}><AppIcon name="books-vertical" size={18} />Catalogue</Link>
        <Link to="/photos" onClick={onClose}><AppIcon name="instagram" size={18} />Photo Album</Link>
      </div>
      {error && <p role="alert" className="profile-drawer__error">{error}</p>}
      <footer className="profile-drawer__footer"><button type="button" onClick={onSignOut}>Sign out</button></footer>
    </section>
  );
}

type FolderChoice = { kind: "local" | "dropbox"; source?: LibrarySource };
type VPSChoice = { source?: LibrarySource };

function Sources({ onboarding, onBack, onSignOut }: { onboarding: boolean; onBack: () => void; onSignOut: () => void }) {
  const { library, snapshot: { preferences, status, dropbox } } = usePersonalLibrary();
  const input = useRef<HTMLInputElement>(null);
  const folderChoice = useRef<FolderChoice>(null);
  const [vps, setVps] = useState<VPSChoice>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const keepFolder = canKeepFolder();

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (cause) {
      if (!(cause instanceof DOMException && cause.name === "AbortError")) {
        setError(cause instanceof Error ? cause.message : "Couldn’t connect this folder.");
      }
      return false;
    } finally {
      setBusy(false);
    }
    return true;
  }

  function choose(kind: SourceKind, source?: LibrarySource) {
    setError("");
    if (kind === "vps") {
      setVps({ source });
    } else if (keepFolder) {
      void run(() => library.pickFolder(kind, source));
    } else {
      folderChoice.current = { kind, source };
      input.current?.click();
    }
  }

  function connect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    void run(() => library.connectVPS(
      String(data.get("url")), String(data.get("label")), String(data.get("username")), String(data.get("password")), vps?.source,
    )).then((saved) => { if (saved) setVps(undefined); });
  }

  return (
    <section className="reader-panel-surface profile-drawer">
      <header className="profile-drawer__header">
        {!onboarding && <button type="button" onClick={onBack} aria-label="Back to Profile"><AppIcon name="arrow-left" size={18} /></button>}
        <h2>{onboarding ? "Set up your library" : "Locations"}</h2>
      </header>
      {onboarding && <p className="profile-drawer__note">Connect folders to find PDFs in Locations and images in Photo Album.</p>}
      {preferences.sources.length > 0 && (
        <div className="profile-drawer__group">
          {preferences.sources.map((source) => {
            if (source.kind === "dropbox-cloud") return null;
            const kind = source.kind;
            const state = status[source.id]?.state ?? "disconnected";
            return <div className="profile-source" key={source.id}>
              <AppIcon name={sourceIcon[source.kind]} size={18} />
              <div className="profile-source__name">
                <strong>{source.name}</strong>
                <small>{status[source.id]?.error ?? (state === "ready" ? sourceLabels[source.kind] : state === "scanning" ? "Scanning…" : "Reconnect to open files")}</small>
              </div>
              {state === "ready" && <button type="button" disabled={busy} onClick={() => void run(() => library.refresh(source))}
                aria-label={"Refresh " + source.name}><AppIcon name="retry" size={16} /></button>}
              {state !== "scanning" && <button type="button" disabled={busy} onClick={() => choose(kind, source)}
                aria-label={"Reconnect " + source.name}><AppIcon name="edit" size={16} /></button>}
              <button type="button" disabled={busy} onClick={() => void run(() => library.disconnect(source))}
                aria-label={"Disconnect " + source.name}><AppIcon name="close" size={16} /></button>
            </div>;
          })}
        </div>
      )}
      {!vps ? (
        <div className="profile-drawer__group" aria-label="Add a folder">
          {(["local", "dropbox", "vps"] as const).map((kind) => (
            <button type="button" key={kind} disabled={busy} onClick={() => choose(kind)}>
              <AppIcon name={sourceIcon[kind]} size={18} />{sourceLabels[kind]}
            </button>
          ))}
        </div>
      ) : (
        <form className="profile-drawer__group profile-drawer__vps" onSubmit={connect}>
          <label>Folder label<input name="label" defaultValue={vps.source?.name} placeholder="Optional" /></label>
          <label>HTTPS WebDAV folder URL<input name="url" type="url" required defaultValue={vps.source?.address} placeholder="https://example.com/books/" /></label>
          <label>Username<input name="username" autoCapitalize="none" autoComplete="off" /></label>
          <label>Password<input name="password" type="password" autoComplete="off" /></label>
          <p className="profile-drawer__note">Use the final folder URL. The server must allow this site in CORS. Credentials stay in this tab until you sign out or reload.</p>
          <div>
            <button type="button" disabled={busy} onClick={() => { setVps(undefined); setError(""); }}>Cancel</button>
            <button type="submit" disabled={busy}>{busy ? "Connecting…" : "Connect"}</button>
          </div>
        </form>
      )}
      <input type="file" ref={(element) => {
        input.current = element;
        element?.setAttribute("webkitdirectory", "");
      }} multiple hidden onChange={(event) => {
        const files = event.currentTarget.files;
        const choice = folderChoice.current;
        if (files?.length && choice) void run(() => library.useFiles(choice.kind, files, choice.source));
        event.currentTarget.value = "";
      }} />
      {!vps && <DropboxLocation />}
      {!vps && <p className="profile-drawer__note">
        {keepFolder ? "Your browser may ask you to reconnect folders after reopening Plato." : "Select your folders again after reloading this page."}
      </p>}
      {busy && !vps && <p role="status">Scanning folder…</p>}
      {error && <p className="profile-drawer__error" role="alert">{error}</p>}
      <footer className="profile-drawer__footer">
        {onboarding && <button type="button" disabled={busy} onClick={onSignOut}>Sign out</button>}
        <button type="button" disabled={busy} onClick={() => {
          try { onBack(); } catch { setError("This browser couldn’t save your setup."); }
        }}>{onboarding && !preferences.sources.length && !dropbox?.source ? "Set up later" : "Done"}</button>
      </footer>
    </section>
  );
}
