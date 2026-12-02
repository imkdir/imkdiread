import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { usePersonalImage } from "../hooks/usePersonalImage";
import { personalAPI } from "../services/personalCatalogue";
import { profileActivity, profilePath, type ReadingDay, type RelationshipStats } from "../services/profile";
import type { Quote, ReadingActivity, User, Work } from "../types";
import { PanelBody, PanelButton, PanelGroupedTable, PanelHeader, PanelNavButton, PanelPlaceholderCell, PanelSurface, PanelTableCell } from "../ui/panel";
import { AppIcon } from "./AppIcon";
import { ProfileActivities } from "./ProfileActivities";
import { ProfileBanner } from "./ProfileBanner";
import { ProfileRelationshipRows, type ProfileRelationship } from "./ProfileRelationships";
import { ReadingHeatmap } from "./ReadingHeatmap";

interface PublicProfile {
  userInfo: User & { banner_url?: string | null; tagline?: string | null };
  reading: Work[];
  favorites: Work[];
  shelved: Work[];
  quotes: Quote[];
  activities: ReadingActivity[];
  readingDays: ReadingDay[];
  relationships: RelationshipStats;
}

const libraryLabels = { reading: "Reading", favorites: "Favorites", shelved: "Shelved", timeline: "Timeline" };
type LibrarySection = keyof typeof libraryLabels;

export function PublicProfilePanel({ username, isOpen, onBack, onRelationships }: {
  username: string;
  isOpen: boolean;
  onBack: () => void;
  onRelationships: (kind: ProfileRelationship) => void;
}) {
  const [profile, setProfile] = useState<PublicProfile>();
  const [activityDay, setActivityDay] = useState<string>();
  const [librarySection, setLibrarySection] = useState<LibrarySection>();
  const [loadError, setLoadError] = useState("");
  const [followError, setFollowError] = useState("");
  const [saving, setSaving] = useState(false);
  const path = profilePath(username);
  const avatar = usePersonalImage(profile?.userInfo.avatar_url ?? undefined);

  useEffect(() => {
    if (!isOpen) return;
    const controller = new AbortController();
    void personalAPI<PublicProfile>(path, { signal: controller.signal }).then((data) => {
      if (!controller.signal.aborted) {
        setProfile(data);
        setLoadError("");
      }
    }).catch((cause: unknown) => {
      if (!controller.signal.aborted) setLoadError(cause instanceof Error ? cause.message : "Couldn’t load this profile.");
    });
    return () => controller.abort();
  }, [isOpen, path]);

  async function toggleFollow() {
    if (saving || !profile) return;
    setSaving(true);
    setFollowError("");
    try {
      const { relationships } = await personalAPI<{ relationships: RelationshipStats }>(path + "/follow", {
        method: "PUT", body: JSON.stringify({ following: !profile.relationships.isFollowing }),
      });
      setProfile((current) => current && { ...current, relationships });
    } catch (cause) {
      setFollowError(cause instanceof Error ? cause.message : "Couldn’t update following.");
    } finally {
      setSaving(false);
    }
  }

  const backButton = <PanelNavButton aria-label="Back" title="Back" onClick={onBack} />;
  if (!profile) {
    return (
      <PanelSurface>
        <PanelHeader title={username} leading={backButton} />
        <PanelBody>
          <PanelPlaceholderCell role={loadError ? "alert" : "status"}>{loadError || "Loading profile…"}</PanelPlaceholderCell>
        </PanelBody>
      </PanelSurface>
    );
  }

  if (activityDay) {
    const entries = profile.activities.map(profileActivity).filter(({ timestamp }) => timestamp.slice(0, 10) === activityDay);
    return <ProfileActivities day={activityDay} publicEntries={entries} onBack={() => setActivityDay(undefined)} />;
  }

  if (librarySection) {
    return <PublicProfileLibrary profile={profile} section={librarySection} onBack={() => setLibrarySection(undefined)} />;
  }

  const { userInfo, relationships, readingDays } = profile;
  return (
    <PanelSurface>
      <PanelBody className="profile-drawer__body">
        <ProfileBanner source={userInfo.banner_url} active={isOpen} leading={backButton}>
          <div className="profile-drawer__avatar">
            {avatar ? <img src={avatar} alt="" /> : <AppIcon name="users" size={32} />}
          </div>
          <h2>{userInfo.username}</h2>
        </ProfileBanner>
        {userInfo.tagline && <p className="profile-drawer__tagline">{userInfo.tagline}</p>}
        <div className="profile-drawer__public-actions">
          {userInfo.email && <p>{userInfo.email}</p>}
          <PanelButton variant="bordered" disabled={saving} onClick={() => void toggleFollow()}>
            {relationships.isFollowing ? "Unfollow" : "Follow"}
          </PanelButton>
          {followError && <p className="profile-drawer__error" role="alert">{followError}</p>}
        </div>
        <ReadingHeatmap server={readingDays} onSelectDay={setActivityDay} />
        <PanelGroupedTable className="profile-drawer__list">
          <ProfileRelationshipRows counts={relationships} onOpen={onRelationships} />
        </PanelGroupedTable>
        <PanelGroupedTable className="profile-drawer__list">
          {(["reading", "favorites", "shelved", "timeline"] as const).map((kind) => (
            <PanelTableCell key={kind} title={libraryLabels[kind]} icon={kind === "timeline" ? "clock" : "book-open"}
              subtitle={kind === "timeline" ? profile.activities.length + profile.quotes.length : profile[kind].length}
              onClick={() => setLibrarySection(kind)} />
          ))}
        </PanelGroupedTable>
      </PanelBody>
    </PanelSurface>
  );
}

function PublicProfileLibrary({ profile, section, onBack }: {
  profile: PublicProfile;
  section: LibrarySection;
  onBack: () => void;
}) {
  const navigate = useNavigate();
  const workAction = (id?: string) => id ? () => navigate("/work/" + encodeURIComponent(id)) : undefined;
  const timeline = [
    ...profile.quotes.map((quote) => ({
      key: "quote:" + quote.id,
      title: quote.quote,
      details: [quote.work?.title, quote.page_number ? "Page " + quote.page_number : undefined],
      date: quote.created_at,
      work: quote.work?.id,
    })),
    ...profile.activities.map((activity, i) => ({
      key: "activity:" + i,
      title: activity.work?.title || "Reading activity",
      details: [activity.current_page ? "Page " + activity.current_page : undefined, activity.notes],
      date: activity.created_at,
      work: activity.work?.id,
    })),
  ].sort((a, b) => Date.parse(b.date) - Date.parse(a.date));

  return (
    <PanelSurface>
      <PanelHeader title={libraryLabels[section]} leading={
        <PanelNavButton aria-label="Back to Profile" title="Back to Profile" onClick={onBack} />
      } />
      <PanelBody>
        <PanelGroupedTable className="profile-drawer__list">
          {section === "timeline" ? (
            timeline.length ? timeline.map(({ key, title, details, date, work }) => (
              <PanelTableCell key={key} layout="stack" title={title}
                subtitle={[...details, date?.slice(0, 10)].filter(Boolean).join(" · ")} onClick={workAction(work)} />
            )) : <PanelPlaceholderCell>No public quotes or activity yet.</PanelPlaceholderCell>
          ) : (
            profile[section].length ? profile[section].map((work) => (
              <PanelTableCell key={work.id} layout="stack" icon="book-open" title={work.title}
                subtitle={section === "reading" && work.current_page
                  ? "Page " + work.current_page + (work.page_count ? " of " + work.page_count : "") : work.authors?.join(", ")}
                onClick={workAction(work.id)} />
            )) : <PanelPlaceholderCell>No books yet.</PanelPlaceholderCell>
          )}
        </PanelGroupedTable>
      </PanelBody>
    </PanelSurface>
  );
}
