import { useCallback, useEffect, useState } from "react";
import { Outlet, useLocation, useMatch, useNavigate } from "react-router-dom";
import { useAuth } from "./AuthContext";
import { request } from "../utils/APIClient";
import { getApiErrorMessage, readJsonSafe } from "../utils/apiResponse";

import { DictionaryDrawer } from "./DictionaryDrawer";
import { GuestInbox } from "./GuestInbox";
import { ReaderSlidePanel } from "./ReaderEdgeBookmarks";
import { ProfileDrawer, type ProfileSection } from "./ProfileDrawer";
import { isPersonalWorkId, personalWorkPrefix } from "../services/personalCatalogue";
import { catalogueReviewQueues } from "../services/personalLibrary";
import { PersonalLibraryProvider, usePersonalLibrary } from "./PersonalLibraryContext";
import { SearchDrawer } from "../pages/SearchPage";

interface OpenDictionaryDetail {
  query?: string;
}

const keepHomePanelOpen = () => {};

export function ReaderLayout({ mobile }: { mobile: boolean }) {
  const { user } = useAuth();
  return <PersonalLibraryProvider accountId={user?.id}><ReaderLayoutContent mobile={mobile} /></PersonalLibraryProvider>;
}

function ReaderLayoutContent({ mobile }: { mobile: boolean }) {
  const { user, logout } = useAuth();
  const { snapshot } = usePersonalLibrary();
  const onboarding = Boolean(user) && !snapshot.preferences.setupComplete;
  const location = useLocation();
  const navigate = useNavigate();
  const routeWorkId = useMatch("/work/:workId/*")?.params.workId ?? null;
  const workId = isPersonalWorkId(routeWorkId) ? null : routeWorkId;

  const [openDictionaryForWorkId, setOpenDictionaryForWorkId] = useState<
    string | null
  >(null);
  const [inboxOpen, setInboxOpen] = useState(false);
  const [profileSelection, setProfileSelection] = useState<{ key: string; section: ProfileSection }>();
  const [openedReviewKey, setOpenedReviewKey] = useState<string>();
  const reviewWorkId = routeWorkId && isPersonalWorkId(routeWorkId) ? routeWorkId.slice(personalWorkPrefix.length) : undefined;
  const fromReview = Boolean(reviewWorkId && location.state?.catalogueReview);
  if (fromReview && openedReviewKey !== location.key) {
    setOpenedReviewKey(location.key);
    setInboxOpen(true);
    setProfileSelection({ key: location.key, section: "review" });
  }
  const profileSection = profileSelection?.key !== location.key && location.state?.openLocations
    ? "sources" : profileSelection?.section === "review" && !fromReview ? "messages" : profileSelection?.section ?? "profile";
  const setProfileSection = useCallback((section: ProfileSection) => {
    setProfileSelection({ key: location.key, section });
  }, [location.key]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [unreadInboxCount, setUnreadInboxCount] = useState(0);
  const [dictionaryInitialQuery, setDictionaryInitialQuery] = useState("");
  const [dictionaryRequestKey, setDictionaryRequestKey] = useState(0);

  const isHome = location.pathname === "/";
  const [homeSelection, setHomeSelection] = useState<{ locationKey: string; panel: "search" | "inbox" | "none" }>();
  const homePanel = homeSelection?.locationKey === location.key
    ? homeSelection.panel
    : location.state?.from || location.state?.openInbox || location.state?.openLocations ? "inbox" : mobile && !user ? "none" : "search";
  const isInboxOpen = onboarding || (isHome ? homePanel === "inbox" : inboxOpen);
  const isSearchOpen = !onboarding && (isHome ? homePanel === "search" : searchOpen);
  const selectHomePanel = useCallback((panel: "search" | "inbox" | "none") => {
    setHomeSelection({ locationKey: location.key, panel });
  }, [location.key]);

  const isDictOpen = Boolean(workId) && openDictionaryForWorkId === workId;
  const toggleDictionary = () => {
    setDictionaryInitialQuery("");
    setDictionaryRequestKey(0);
    setOpenDictionaryForWorkId((current) => current === workId ? null : workId);
  };

  const focusSearch = useCallback(() => {
    window.requestAnimationFrame(() => {
      document.getElementById("reader-search-input")?.focus({ preventScroll: true });
    });
  }, []);

  const openSearch = useCallback(() => {
    if (isHome) selectHomePanel("search");
    else setSearchOpen(true);
    focusSearch();
  }, [focusSearch, isHome, selectHomePanel]);

  const openProfile = useCallback(() => {
    if (isHome) selectHomePanel("inbox");
    else setInboxOpen(true);
  }, [isHome, selectHomePanel]);

  useEffect(() => {
    const openSources = () => {
      setProfileSection("sources");
      openProfile();
    };
    window.addEventListener("open-reader-inbox", openProfile);
    window.addEventListener("open-reader-sources", openSources);
    return () => {
      window.removeEventListener("open-reader-inbox", openProfile);
      window.removeEventListener("open-reader-sources", openSources);
    };
  }, [openProfile, setProfileSection]);

  const refreshInboxUnreadCount = useCallback(async () => {
    if (!user) {
      setUnreadInboxCount(0);
      return;
    }

    try {
      const res = await request("/api/inbox/unread-count");
      const data = await readJsonSafe<{
        unread_count?: number;
        error?: string;
      }>(res);

      if (!res.ok) {
        throw new Error(
          getApiErrorMessage(data, "Failed to load inbox count."),
        );
      }

      setUnreadInboxCount(Number(data?.unread_count || 0));
    } catch (error) {
      console.error("Failed to refresh inbox count", error);
    }
  }, [user]);

  useEffect(() => {
    void refreshInboxUnreadCount();
  }, [location.pathname, refreshInboxUnreadCount]);

  useEffect(() => {
    const handleOpenSearchDrawer = (event: Event) => {
      const customEvent = event as CustomEvent<{ query?: string }>;
      setSearchQuery(customEvent.detail?.query || "");
      openSearch();
    };

    window.addEventListener("open-search-drawer", handleOpenSearchDrawer);
    return () =>
      window.removeEventListener("open-search-drawer", handleOpenSearchDrawer);
  }, [openSearch]);

  useEffect(() => {
    const handleOpenDictionary = (event: Event) => {
      if (!workId) return;

      const customEvent = event as CustomEvent<OpenDictionaryDetail | string>;
      const rawDetail = customEvent.detail;
      const query =
        typeof rawDetail === "string"
          ? rawDetail.trim()
          : rawDetail?.query?.trim() || "";

      if (!query) return;
      if (!user) {
        window.dispatchEvent(new Event("open-reader-inbox"));
        return;
      }

      setDictionaryInitialQuery(query);
      setDictionaryRequestKey((current) => current + 1);
      setOpenDictionaryForWorkId(workId);
    };

    window.addEventListener("open-dictionary", handleOpenDictionary);
    return () =>
      window.removeEventListener("open-dictionary", handleOpenDictionary);
  }, [user, workId]);

  // 3. Global Shortcuts (Escape to close modals / Cmd+K to search)
  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      // Cmd/Ctrl + K -> Global Search
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        openSearch();
        return;
      }

      // Escape -> Smart Back / Close UI
      if (e.key === "Escape") {
        if (onboarding) return;
        if (isHome) {
          if (isInboxOpen) selectHomePanel(mobile && !user ? "none" : "search");
          return;
        }
        if (isDictOpen) {
          setOpenDictionaryForWorkId(null);
          return;
        }
        if (isSearchOpen) {
          setSearchOpen(false);
          return;
        }
        if (isInboxOpen) {
          setInboxOpen(false);
          return;
        }

        const appEscapeEvent = new Event("app-escape", {
          bubbles: false,
          cancelable: true,
        });
        window.dispatchEvent(appEscapeEvent);
        if (appEscapeEvent.defaultPrevented) {
          return;
        }

        if (
          ["INPUT", "TEXTAREA"].includes(document.activeElement?.tagName || "")
        ) {
          (document.activeElement as HTMLElement).blur();
          return;
        }

        if (document.fullscreenElement) return;
        if (document.querySelector(".video-modal-wrap")) return;

        navigate(-1);
      }
    };

    window.addEventListener("keydown", handleGlobalKeyDown);
    return () => window.removeEventListener("keydown", handleGlobalKeyDown);
  }, [navigate, isHome, isDictOpen, isSearchOpen, isInboxOpen, openSearch, selectHomePanel, mobile, user, onboarding]);

  return (
    <div className="reader-layout">
      {user && workId && (
        <DictionaryDrawer
          key={workId}
          workId={workId}
          isOpen={isDictOpen}
          onToggle={toggleDictionary}
          initialQuery={dictionaryInitialQuery}
          initialRequestKey={dictionaryRequestKey}
        />
      )}

      {(!mobile || user || !isHome) && <SearchDrawer
        isOpen={isSearchOpen}
        onToggle={() => {
          if (isHome || !isSearchOpen) openSearch();
          else setSearchOpen(false);
        }}
        onClose={isHome ? keepHomePanelOpen : () => setSearchOpen(false)}
        query={searchQuery}
        onQueryChange={setSearchQuery}
      />}

      <ReaderSlidePanel
        kind="inbox"
        mode={isInboxOpen ? "open" : "closed"}
        onToggle={() => {
          if (onboarding) return;
          if (isHome) selectHomePanel(isInboxOpen ? (mobile && !user ? "none" : "search") : "inbox");
          else setInboxOpen((open) => !open);
        }}
        onClose={isHome || onboarding ? keepHomePanelOpen : () => setInboxOpen(false)}
        label={user ? "Profile" : "Sign in"}
        icon="users"
        hasUnread={Boolean(user) && (unreadInboxCount > 0 || catalogueReviewQueues(snapshot).pending.length > 0)}
      >
        {user ? (
          <ProfileDrawer
            key={user.id}
            user={user}
            isOpen={isInboxOpen}
            section={profileSection}
            select={setProfileSection}
            onClose={isHome ? keepHomePanelOpen : () => setInboxOpen(false)}
            workId={workId}
            reviewWorkId={reviewWorkId}
            locationsError={location.state?.openLocations ? location.state?.dropboxError : undefined}
            onUnreadCountChange={setUnreadInboxCount}
            onSignOut={() => { setProfileSection("profile"); openProfile(); logout(); }}
          />
        ) : (
          <GuestInbox isOpen={isInboxOpen} />
        )}
      </ReaderSlidePanel>

      <main className="reader-layout__content">
        <Outlet />
      </main>
    </div>
  );
}
