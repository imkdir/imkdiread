import { useEffect, useState, type FormEvent } from "react";
import { request, resolveApiUrl } from "../utils/APIClient";
import { getApiErrorMessage, readJsonSafe } from "../utils/apiResponse";
import { catalogueReviewQueues, libraryLocations, utcDay } from "../services/personalLibrary";
import type { User } from "../types";
import { AppIcon } from "./AppIcon";
import { LocationConnections } from "./LocationConnections";
import { InboxDrawer } from "./InboxDrawer";
import { usePersonalLibrary } from "./PersonalLibraryContext";
import { PersonalBookInfo } from "./detail/PersonalBookInfo";
import { ProfilePhotoAlbum } from "./ProfilePhotoAlbum";
import "./ProfileDrawer.css";

export type ProfileSection = "profile" | "sources" | "messages" | "photos" | "review";

interface Summary {
  username: string;
  avatarURL?: string;
  tagline?: string;
  readingDays: { day: string; count: number }[];
}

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

export function ProfileDrawer({ user, isOpen, section, select, onClose, workId, reviewWorkId, locationsError, onUnreadCountChange, onSignOut }: {
  user: User;
  isOpen: boolean;
  section: ProfileSection;
  select: (section: ProfileSection) => void;
  onClose: () => void;
  workId: string | null;
  reviewWorkId?: string;
  locationsError?: string;
  onUnreadCountChange: (count: number) => void;
  onSignOut: () => void;
}) {
  const { library, snapshot } = usePersonalLibrary();
  const { preferences } = snapshot;
  const onboarding = !preferences.setupComplete;
  const reviewCount = catalogueReviewQueues(snapshot).pending.length;
  const reviewWork = snapshot.catalogue.find(({ id }) => id === reviewWorkId);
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

  if (!onboarding && section === "review" && reviewWork) {
    return <div className="reader-panel-surface profile-drawer--book-editor">
      <PersonalBookInfo key={reviewWork.id} work={reviewWork} active={isOpen} onBack={() => select("messages")} />
    </div>;
  }
  if (!onboarding && section === "photos") {
    return <ProfilePhotoAlbum accountId={user.id} active={isOpen} onBack={() => select("profile")} />;
  }
  if (!onboarding && (section === "messages" || section === "review")) {
    return <InboxDrawer isOpen={isOpen} workId={workId} onClose={onClose} onBack={() => select("profile")}
      onUnreadCountChange={onUnreadCountChange} />;
  }
  if (onboarding || section === "sources") {
    return <Sources onboarding={onboarding} locationsError={locationsError} onBack={() => {
      if (onboarding) library.finishSetup();
      select("profile");
    }} />;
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
        <button type="button" onClick={() => select("sources")}><AppIcon name="folder" size={18} /><span>Locations</span>
          <span className="profile-drawer__value">{libraryLocations(snapshot).length}</span></button>
        <button type="button" onClick={() => select("messages")}><AppIcon name="inbox" size={18} /><span>Inbox</span>
          {reviewCount > 0 && <span className="profile-drawer__value" aria-label={reviewCount + " works to confirm"}>{reviewCount}</span>}</button>
      </div>
      <div className="profile-drawer__group">
        <button type="button" onClick={() => select("photos")}><AppIcon name="instagram" size={18} />Photo Album</button>
      </div>
      {error && <p role="alert" className="profile-drawer__error">{error}</p>}
      <footer className="profile-drawer__footer"><button type="button" onClick={onSignOut}>Sign out</button></footer>
    </section>
  );
}

function Sources({ onboarding, locationsError, onBack }: { onboarding: boolean; locationsError?: string; onBack: () => void }) {
  const [error, setError] = useState("");
  const backLabel = onboarding ? "Continue to Profile" : "Back to Profile";
  return (
    <section className="reader-panel-surface profile-drawer">
      <header className="profile-drawer__header">
        <button type="button" aria-label={backLabel} title={backLabel} onClick={() => {
          try { onBack(); } catch { setError("This browser couldn’t save your setup."); }
        }}><AppIcon name="chevron-backward" size={18} /></button>
        <h2>Locations</h2>
      </header>
      <LocationConnections />
      {locationsError && <p className="profile-drawer__error" role="alert">{locationsError}</p>}
      {error && <p className="profile-drawer__error" role="alert">{error}</p>}
    </section>
  );
}
