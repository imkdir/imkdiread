import { useAuth } from "./AuthContext";
import { createAccountController, isCurrentAccountScope } from "../application/accountScope";
import { useCallback, useEffect, useRef, useState } from "react";
import { request } from "../utils/APIClient";
import { getApiErrorMessage, readJsonSafe } from "../utils/apiResponse";
import { uploadProfileImage, type ProfileSummary } from "../services/profile";
import type { User } from "../types";
import {
  PanelBody,
  PanelButton,
  PanelFooter,
  PanelGroupedTable,
  PanelHeader,
  PanelImageUpload,
  PanelInlineEdit,
  PanelIssue,
  PanelNavButton,
  PanelSurface,
  PanelTableCell,
} from "../ui/panel";
import { LocationConnections } from "./LocationConnections";
import { DropboxFolderPicker } from "./DropboxFolderPicker";
import { InboxDrawer } from "./InboxDrawer";
import { usePersonalLibrary } from "./PersonalLibraryContext";
import { ProfileActivities } from "./ProfileActivities";
import { ProfileBanner } from "./ProfileBanner";
import { ProfileLibrary } from "./ProfileLibrary";
import { ReadingHeatmap } from "./ReadingHeatmap";
import { ProfilePhotoAlbum } from "./ProfilePhotoAlbum";
import { ProfilePreferences } from "./ProfilePreferences";
import { CatalogueDashboard } from "./CatalogueDashboard";
import { AuthorsDashboard } from "./AuthorsDashboard";
import "./ProfileDrawer.css";

export type ProfileSection = "profile" | "library" | "sources" | "messages" | "photos" | "authors" | "catalogue" | "preferences";

export function ProfileDrawer({ user, isOpen, section, readingGuideRequest, select, onClose, onClosePreferences, workId, locationsError, homeWallpaperRevision, onSelectWallpaper, onOpenQuotes, onSignOut }: {
  user: User;
  isOpen: boolean;
  section: ProfileSection;
  readingGuideRequest?: number;
  select: (section: ProfileSection) => void;
  onClose: () => void;
  onClosePreferences: () => void;
  workId: string | null;
  locationsError?: string;
  homeWallpaperRevision: number;
  onSelectWallpaper: (key: string) => void;
  onOpenQuotes: () => void;
  onSignOut: () => void;
}) {
  const { scope } = useAuth();
  const { library, snapshot } = usePersonalLibrary();
  const { preferences } = snapshot;
  const onboarding = !preferences.setupComplete;
  const libraryCount = snapshot.items.filter(item => item.media === "pdf").length;
  const [summary, setSummary] = useState<ProfileSummary>();
  const [activityDay, setActivityDay] = useState<string>();
  const [sourcesFromLibrary, setSourcesFromLibrary] = useState(false);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const mutation = useRef(false);
  const readEpoch = useRef(0);
  const [loadError, setLoadError] = useState("");
  const active = isOpen && !onboarding && section === "profile" && !activityDay;

  useEffect(() => {
    if (!active || saving || !isCurrentAccountScope(scope)) return;
    const epoch = ++readEpoch.current;
    const controller = createAccountController(scope);
    const current = () => !controller.signal.aborted && epoch === readEpoch.current && isCurrentAccountScope(scope);
    async function load() {
      try {
        const response = await request("/api/profile/me/summary", { signal: controller.signal });
        const data = await readJsonSafe<ProfileSummary>(response);
        if (!response.ok || !data) throw new Error("Couldn’t load your profile.");
        if (current()) { setSummary(data); setLoadError(""); }
      } catch (cause) {
        if (current()) setLoadError(cause instanceof Error ? cause.message : "Couldn’t load your profile.");
      }
    }
    void load();
    return () => controller.abort();
  }, [active, saving, scope]);

  async function saveTagline(nextTagline: string) {
    if (mutation.current || !isCurrentAccountScope(scope)) return;
    if (Array.from(nextTagline).length > 160) {
      setError("Tagline must be 160 characters or fewer.");
      return;
    }
    mutation.current = true;
    ++readEpoch.current;
    setSaving(true);
    setError("");
    try {
      const response = await request("/api/profile/me/summary", {
        method: "PUT", body: JSON.stringify({ tagline: nextTagline }),
      });
      const data = await readJsonSafe<{ success?: boolean; error?: string }>(response);
      if (!response.ok || !data?.success) throw new Error(getApiErrorMessage(data, "Couldn’t save the tagline."));
      if (!isCurrentAccountScope(scope)) return;
      setSummary((current) => ({ username: user.username, readingDays: [], ...current, tagline: nextTagline }));
    } catch (cause) {
      if (isCurrentAccountScope(scope)) setError(cause instanceof Error ? cause.message : "Couldn’t save the tagline.");
    } finally {
      mutation.current = false;
      setSaving(false);
    }
  }

  async function saveImage(file: File, field: "avatar" | "banner") {
    if (mutation.current || !isCurrentAccountScope(scope)) return;
    mutation.current = true;
    ++readEpoch.current;
    setSaving(true);
    setError("");
    try {
      const url = await uploadProfileImage(field, file);
      if (!isCurrentAccountScope(scope)) return;
      setSummary((current) => ({
        username: user.username, readingDays: [], ...current, [field + "URL"]: url,
      }));
    } catch (cause) {
      if (isCurrentAccountScope(scope)) setError(cause instanceof Error ? cause.message : "Couldn’t save the " + field + ".");
    } finally {
      mutation.current = false;
      setSaving(false);
    }
  }

  const backToOwner = useCallback(() => {
    setActivityDay(undefined);
    setSourcesFromLibrary(false);
    select("profile");
  }, [select]);

  if (!onboarding && section === "library") {
    return (
      <ProfileLibrary
        onBack={backToOwner}
        onOpenFolders={() => {
          setSourcesFromLibrary(true);
          select("sources");
        }}
        onClose={onClose}
      />
    );
  }
  if (!onboarding && section === "photos") {
    return <ProfilePhotoAlbum accountId={user.id} onBack={backToOwner} onSelectWallpaper={onSelectWallpaper} />;
  }
  if (!onboarding && section === "catalogue" && user.role === "admin") {
    return <CatalogueDashboard active={isOpen} onBack={backToOwner} />;
  }
  if (!onboarding && section === "authors" && user.role === "admin") {
    return <AuthorsDashboard active={isOpen} onBack={backToOwner} />;
  }
  if (!onboarding && section === "preferences") {
    return <ProfilePreferences key={readingGuideRequest ?? "root"} initialPage={readingGuideRequest === undefined ? null : "Reading Guide"} onBack={backToOwner} onClose={onClosePreferences} />;
  }
  if (!onboarding && section === "messages") {
    return <InboxDrawer isOpen={isOpen} workId={workId} onClose={onClose} onBack={backToOwner} />;
  }
  if (onboarding || section === "sources") {
    const fromLibrary = !onboarding && sourcesFromLibrary;
    return <Sources onboarding={onboarding} fromLibrary={fromLibrary} locationsError={locationsError} onBack={() => {
      if (onboarding) {
        library.finishSetup();
        backToOwner();
        return;
      }
      if (fromLibrary) {
        setSourcesFromLibrary(false);
        select("library");
        return;
      }
      backToOwner();
    }} />;
  }

  if (isOpen && activityDay) {
    const local = library.readingActivities(activityDay);
    return <ProfileActivities key={activityDay} day={activityDay} local={local.entries} unlisted={local.unlisted}
      onBack={() => setActivityDay(undefined)} onDeleteLocal={activity => library.deleteReadingActivity(activityDay, activity)} />;
  }

  return (
    <PanelSurface className="profile-drawer">
      <PanelHeader visibility="content-hover" trailing={<PanelImageUpload
        shape="square" aria-label="Change profile banner" title="Banner" placeholderSize={18}
        disabled={saving} onSelect={(file) => void saveImage(file, "banner")} />} />
      <PanelBody className="profile-drawer__body">
        <ProfileBanner source={summary?.bannerURL} active={active}>
          <PanelImageUpload
            shape="circle"
            source={summary?.avatarURL ?? undefined}
            accept="image/png,image/jpeg,image/webp,image/gif"
            placeholderIcon="users"
            placeholderSize={32}
            aria-label="Change avatar"
            title="Avatar"
            disabled={saving}
            onSelect={(file) => void saveImage(file, "avatar")}
          />
          <h2>{summary?.username ?? user.username}</h2>
        </ProfileBanner>
        <PanelInlineEdit
          align="center"
          className="profile-drawer__tagline"
          value={summary?.tagline ?? ""}
          placeholder="Add a tagline"
          aria-label="Tagline"
          maxLength={160}
          disabled={saving}
          onSave={saveTagline}
        />
        <ReadingHeatmap active={active} homeWallpaperRevision={homeWallpaperRevision} server={summary?.readingDays ?? []} personal={preferences.activity} onSelectDay={setActivityDay} />
        <PanelGroupedTable>
          <PanelTableCell
            layout="inline"
            icon="books-vertical"
            title="Library"
            subtitle={libraryCount}
            subtitleVariant="capsule"
            subtitleLabel={`${libraryCount} ${libraryCount === 1 ? "file" : "files"}`}
            onClick={() => {
              setSourcesFromLibrary(false);
              select("library");
            }}
          />
          <PanelTableCell layout="inline" icon="memory" title="Memories" onClick={onOpenQuotes} />
          <PanelTableCell
            layout="inline"
            icon="photo"
            title="Photos"
            onClick={() => select("photos")}
          />
          <PanelTableCell
            layout="inline"
            icon="inbox"
            title="Inbox"
            onClick={() => select("messages")}
          />
          <PanelTableCell layout="inline" icon="settings" title="Preferences" onClick={() => select("preferences")} />
        </PanelGroupedTable>
        {user.role === "admin" && (
          <PanelGroupedTable>
            <PanelTableCell layout="inline" icon="books-vertical" title="Catalogue" onClick={() => select("catalogue")} />
            <PanelTableCell
              layout="inline"
              icon="users"
              title="Authors"
              onClick={() => select("authors")}
            />
          </PanelGroupedTable>
        )}
      </PanelBody>
      {(error || loadError) && <PanelIssue key={error || loadError} message={error || loadError} onDismiss={error ? () => setError("") : () => setLoadError("")} />}
      <PanelFooter trailing={<PanelButton variant="icon" icon="logout" aria-label="Sign out" title="Sign out" onClick={onSignOut} />} />
    </PanelSurface>
  );
}

function Sources({ onboarding, fromLibrary, locationsError, onBack }: { onboarding: boolean; fromLibrary: boolean; locationsError?: string; onBack: () => void }) {
  const [error, setError] = useState("");
  const [browsingDropbox, setBrowsingDropbox] = useState(false);
  const { library, snapshot } = usePersonalLibrary();
  const [localError, setLocalError] = useState("");
  const [dropboxError, setDropboxError] = useState("");
  const [dismissedLocationError, setDismissedLocationError] = useState<string>();
  const locationIssue = locationsError !== dismissedLocationError ? locationsError : undefined;
  const issue = error || localError || dropboxError || locationIssue || snapshot.dropboxError;
  const issueOwner = error ? "setup" : localError ? "local" : dropboxError ? "dropbox-operation" : locationIssue ? "authorization" : "dropbox-load";
  const backLabel = onboarding ? "Done" : fromLibrary ? "Back to Library" : "Back to Profile";
  if (browsingDropbox) return <DropboxFolderPicker onBack={() => setBrowsingDropbox(false)} />;
  return (
    <PanelSurface>
      <PanelHeader
        leading={
          <PanelNavButton
            direction="back"
            aria-label={backLabel}
            title={onboarding ? "Done" : "Back"}
            onClick={() => {
              try { onBack(); } catch { setError("Couldn’t save setup."); }
            }}
          />
        }
        title="Folders"
      />
      <PanelBody>
        <LocationConnections onBrowseDropbox={() => { setError(""); setBrowsingDropbox(true); }} onError={setLocalError} onDropboxError={setDropboxError} />
      </PanelBody>
      {issue && <PanelIssue key={`${issueOwner}:${issue}`} message={issue} onDismiss={error ? () => setError("") : localError ? () => setLocalError("") : dropboxError ? () => setDropboxError("") : locationIssue ? () => setDismissedLocationError(locationIssue) : undefined}
        action={!error && !localError && !dropboxError && !locationIssue && snapshot.dropboxError ? <button type="button" onClick={() => void library.loadDropbox()}>Retry</button> : undefined}
        dismissible={Boolean(error || localError || dropboxError || locationIssue)} />}
    </PanelSurface>
  );
}
