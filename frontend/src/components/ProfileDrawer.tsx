import { useEffect, useState } from "react";
import { request } from "../utils/APIClient";
import { getApiErrorMessage, readJsonSafe } from "../utils/apiResponse";
import { catalogueReviewQueues, libraryLocations } from "../services/personalLibrary";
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
import { ProfileRelationshipList, ProfileRelationshipRows, type ProfileRelationship } from "./ProfileRelationships";
import { PublicProfilePanel } from "./PublicProfilePanel";
import { ReadingHeatmap } from "./ReadingHeatmap";
import { ProfilePhotoAlbum } from "./ProfilePhotoAlbum";
import "./ProfileDrawer.css";

export type ProfileSection = "profile" | "sources" | "messages" | "photos";

type SocialPage = { kind: "public" | ProfileRelationship; username: string };

export function ProfileDrawer({ user, isOpen, section, select, onClose, workId, locationsError, onUnreadCountChange, onSignOut }: {
  user: User;
  isOpen: boolean;
  section: ProfileSection;
  select: (section: ProfileSection) => void;
  onClose: () => void;
  workId: string | null;
  locationsError?: string;
  onUnreadCountChange: (count: number) => void;
  onSignOut: () => void;
}) {
  const { library, snapshot } = usePersonalLibrary();
  const { preferences } = snapshot;
  const onboarding = !preferences.setupComplete;
  const reviewCount = catalogueReviewQueues(snapshot).pending.length;
  const [summary, setSummary] = useState<ProfileSummary>();
  const [activityDay, setActivityDay] = useState<string>();
  const [socialPages, setSocialPages] = useState<SocialPage[]>([]);
  const socialPage = socialPages.at(-1);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const active = isOpen && !onboarding && section === "profile" && !socialPage;

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    async function load() {
      try {
        const response = await request("/api/profile/me/summary", { signal: controller.signal });
        const data = await readJsonSafe<ProfileSummary>(response);
        if (!response.ok || !data) throw new Error("Couldn’t load your profile.");
        if (!controller.signal.aborted) setSummary(data);
      } catch (cause) {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Couldn’t load your profile.");
      }
    }
    void load();
    return () => controller.abort();
  }, [active]);

  async function saveTagline(nextTagline: string) {
    if (saving) return;
    if (Array.from(nextTagline).length > 160) {
      setError("Tagline must be 160 characters or fewer.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      const response = await request("/api/profile/me/summary", {
        method: "PUT", body: JSON.stringify({ tagline: nextTagline }),
      });
      const data = await readJsonSafe<{ success?: boolean; error?: string }>(response);
      if (!response.ok || !data?.success) throw new Error(getApiErrorMessage(data, "Couldn’t save the tagline."));
      setSummary((current) => ({ username: user.username, readingDays: [], ...current, tagline: nextTagline }));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Couldn’t save the tagline.");
    } finally {
      setSaving(false);
    }
  }

  async function saveImage(file: File, field: "avatar" | "banner") {
    if (saving) return;
    setSaving(true);
    setError("");
    try {
      const url = await uploadProfileImage(field, file);
      setSummary((current) => ({
        username: user.username, readingDays: [], ...current, [field + "URL"]: url,
      }));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Couldn’t save the " + field + ".");
    } finally {
      setSaving(false);
    }
  }

  function openRelationship(kind: ProfileRelationship, username = user.username) {
    setSocialPages((pages) => [...pages, { kind, username }]);
  }

  function openPerson(username: string) {
    setSocialPages((pages) => username === user.username ? [] : [...pages, { kind: "public", username }]);
  }

  function backToOwner() {
    setSocialPages([]);
    setActivityDay(undefined);
    select("profile");
  }

  if (!onboarding && section === "photos") {
    return <ProfilePhotoAlbum accountId={user.id} isAdmin={user.role === "admin"} active={isOpen} onBack={backToOwner} />;
  }
  if (!onboarding && section === "messages") {
    return <InboxDrawer isOpen={isOpen} workId={workId} onClose={onClose} onBack={backToOwner}
      onUnreadCountChange={onUnreadCountChange} />;
  }
  if (onboarding || section === "sources") {
    return <Sources onboarding={onboarding} locationsError={locationsError} onBack={() => {
      if (onboarding) library.finishSetup();
      backToOwner();
    }} />;
  }

  if (socialPage) {
    const { kind, username } = socialPage;
    const back = () => setSocialPages((pages) => pages.slice(0, -1));
    const key = kind + ":" + username;
    return kind === "public" ? (
      <PublicProfilePanel key={key} username={username} isOpen={isOpen} onBack={back}
        onRelationships={(next) => openRelationship(next, username)} />
    ) : (
      <ProfileRelationshipList key={key} username={username} kind={kind} onBack={back} onOpen={openPerson}
        allowLookup={kind === "following" && username === user.username} />
    );
  }

  if (isOpen && activityDay) {
    const local = library.readingActivities(activityDay);
    return <ProfileActivities key={activityDay} day={activityDay} local={local.entries} unlisted={local.unlisted}
      onBack={() => setActivityDay(undefined)} />;
  }

  return (
    <PanelSurface className="profile-drawer">
      <PanelBody className="profile-drawer__body">
        <ProfileBanner source={summary?.bannerURL} active={active} disabled={saving}
          onSelect={(file) => void saveImage(file, "banner")}>
          <PanelImageUpload
            shape="circle"
            source={summary?.avatarURL ?? undefined}
            accept="image/png,image/jpeg,image/webp,image/gif"
            placeholderIcon="users"
            placeholderSize={32}
            aria-label="Change avatar"
            title="Change avatar"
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
        <ReadingHeatmap server={summary?.readingDays ?? []} personal={preferences.activity} onSelectDay={setActivityDay} />
        <PanelGroupedTable>
          <PanelTableCell
            layout="inline"
            icon="folder"
            title="Locations"
            subtitle={libraryLocations(snapshot).length}
            onClick={() => select("sources")}
          />
          <PanelTableCell
            layout="inline"
            icon="inbox"
            title="Inbox"
            subtitle={reviewCount > 0 ? reviewCount : undefined}
            subtitleLabel={reviewCount > 0 ? reviewCount + " works to confirm" : undefined}
            onClick={() => select("messages")}
          />
          <ProfileRelationshipRows counts={summary?.relationships} onOpen={openRelationship} />
        </PanelGroupedTable>
        <PanelGroupedTable>
          <PanelTableCell
            layout="inline"
            icon="instagram"
            title="Photo Album"
            onClick={() => select("photos")}
          />
        </PanelGroupedTable>
        {error && <p role="alert" className="profile-drawer__error">{error}</p>}
      </PanelBody>
      <PanelFooter trailing={<PanelButton variant="borderless" onClick={onSignOut}>Sign out</PanelButton>} />
    </PanelSurface>
  );
}

function Sources({ onboarding, locationsError, onBack }: { onboarding: boolean; locationsError?: string; onBack: () => void }) {
  const [error, setError] = useState("");
  const [browsingDropbox, setBrowsingDropbox] = useState(false);
  const backLabel = onboarding ? "Continue to Profile" : "Back to Profile";
  if (browsingDropbox) return <DropboxFolderPicker onBack={() => setBrowsingDropbox(false)} />;
  return (
    <PanelSurface>
      <PanelHeader
        leading={
          <PanelNavButton
            direction="back"
            aria-label={backLabel}
            title={backLabel}
            onClick={() => {
              try { onBack(); } catch { setError("This browser couldn’t save your setup."); }
            }}
          />
        }
        title="Locations"
      />
      <PanelBody>
        <LocationConnections onBrowseDropbox={() => setBrowsingDropbox(true)} />
        {locationsError && <p className="profile-drawer__error" role="alert">{locationsError}</p>}
        {error && <p className="profile-drawer__error" role="alert">{error}</p>}
      </PanelBody>
    </PanelSurface>
  );
}
