import { createAccountController, isCurrentAccountScope } from "../application/accountScope";
import { isPersonalWorkId } from "../../../shared/readerIdentity.mjs";
import { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useState } from "react";
import { Outlet, useLocation, useMatch, useNavigate } from "react-router-dom";
import { useAuth } from "./AuthContext";
import { request } from "../utils/APIClient";
import { getApiErrorMessage, readJsonSafe } from "../utils/apiResponse";
import { DictionaryDrawer } from "./DictionaryDrawer";
import { GuestInbox } from "./GuestInbox";
import { SlidePanel } from "../ui/panel";
import { useBookmarkRailGeometry } from "../ui/panel/useBookmarkRailGeometry";
import { ProfileDrawer, type ProfileSection } from "./ProfileDrawer";
import { INBOX_CHANGED_EVENT } from "./InboxDrawer";
import {
  accentContrastColor,
  DEFAULT_CONVERSATION_ACCENT_COLOR,
  DEFAULT_PDF_HIGHLIGHT_COLOR,
} from "../services/appearance";
import { PersonalLibraryProvider, usePersonalLibrary } from "./PersonalLibraryContext";
import { useReaderWallpaper } from "./ReaderWallpaper";
import { SearchDrawer } from "../pages/SearchPage";
import { ReleaseNotesPanel } from "./ReleaseNotesPanel";
import { retainWorkPanelHandoff, cancelWorkPanelHandoff } from "../ui/panel/workPanelTransition";

type HomePanel = "search" | "inbox" | "release-notes";

export type ReaderLayoutOutletContext = {
  setActiveWorkId: (workId: string | null) => void;
  mobile: boolean;
  canRotateWallpaper: boolean;
  rotateWallpaper: () => void;
  openReadingGuidePreferences?: () => void;
};

export function ReaderLayout({ mobile }: { mobile: boolean }) {
  const { scope } = useAuth();
  return <PersonalLibraryProvider key={scope.generation} scope={scope}><ReaderLayoutContent mobile={mobile} /></PersonalLibraryProvider>;
}

function ReaderLayoutContent({ mobile }: { mobile: boolean }) {
  useBookmarkRailGeometry();
  const { user, scope, logout } = useAuth();
  const { snapshot } = usePersonalLibrary();
  const onboarding = Boolean(user) && !snapshot.preferences.setupComplete;
  const pdfHighlightColor = snapshot.preferences.pdfHighlightColor ?? DEFAULT_PDF_HIGHLIGHT_COLOR;
  const conversationAccentColor =
    snapshot.preferences.conversationAccentColor ?? DEFAULT_CONVERSATION_ACCENT_COLOR;

  const conversationFontSize = snapshot.preferences.conversationFontSize ?? 16;

  useEffect(() => {
    const rootStyle = document.documentElement.style;
    rootStyle.setProperty("--plato-pdf-highlight", pdfHighlightColor);
    rootStyle.setProperty("--plato-conv-font-size", `${conversationFontSize}px`);
    rootStyle.setProperty("--plato-conv-accent", conversationAccentColor);
    rootStyle.setProperty("--plato-conv-accent-contrast", accentContrastColor(conversationAccentColor));
    return () => {
      rootStyle.removeProperty("--plato-pdf-highlight");
      rootStyle.removeProperty("--plato-conv-font-size");
      rootStyle.removeProperty("--plato-conv-accent");
      rootStyle.removeProperty("--plato-conv-accent-contrast");
    };
  }, [pdfHighlightColor, conversationAccentColor, conversationFontSize]);
  const increaseContrast = snapshot.preferences.increaseContrast !== false;
  const reduceTransparency = snapshot.preferences.reduceTransparency !== false;
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.increaseContrast = String(increaseContrast);
    root.dataset.reduceTransparency = String(reduceTransparency);
    return () => {
      delete root.dataset.increaseContrast;
      delete root.dataset.reduceTransparency;
    };
  }, [increaseContrast, reduceTransparency]);
  const hideConversationControls = snapshot.preferences.hideConversationControlsUntilHover !== false;
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.conversationControls = hideConversationControls ? "hover" : "always";
    return () => { delete root.dataset.conversationControls; };
  }, [hideConversationControls]);
  const location = useLocation();
  const navigate = useNavigate();
  const routeWorkId = useMatch("/work/:workId/*")?.params.workId ?? null;
  useLayoutEffect(() => {
    retainWorkPanelHandoff(location.state?.searchWorkHandoff ? routeWorkId : null);
  }, [location.key, routeWorkId, location.state?.searchWorkHandoff]);
  useEffect(() => () => cancelWorkPanelHandoff(), []);
  const [resolvedWork, setResolvedWork] = useState<{ key: string; workId: string }>();
  const activeWorkId = routeWorkId ?? (resolvedWork?.key === location.key ? resolvedWork.workId : null);
  const workId = isPersonalWorkId(activeWorkId) ? null : activeWorkId;
  const setActiveWorkId = useCallback((nextWorkId: string | null) => {
    setResolvedWork(nextWorkId ? { key: location.key, workId: nextWorkId } : undefined);
  }, [location.key]);
  const { ready: wallpaperReady, homeWallpaperRevision, canRotate: canRotateWallpaper, rotatePhoto: rotateWallpaper, selectPhoto: selectWallpaper, layer: wallpaperLayer } = useReaderWallpaper(mobile);

  const [openDictionaryForWorkId, setOpenDictionaryForWorkId] = useState<
    string | null
  >(null);
  const [inboxOpen, setInboxOpen] = useState(false);
  const [profileSelection, setProfileSelection] = useState<{ key: string; section: ProfileSection; readingGuideRequest?: number }>();
  const profileSection = profileSelection?.key !== location.key
    ? location.state?.wallpaperAccountId === user?.id && location.state?.wallpaperKey
      ? "photos"
      : location.state?.openLocations
      ? "sources"
      : location.state?.openLibrary
        ? "library"
        : "profile"
    : profileSelection?.section ?? "profile";
  const setProfileSection = useCallback((section: ProfileSection) => {
    setProfileSelection({ key: location.key, section });
  }, [location.key]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [unreadInboxCount, setUnreadInboxCount] = useState(0);
  const [dictionaryLookup, setDictionaryLookup] = useState<{ token: number; query: string }>();

  const isHome = location.pathname === "/";
  const isPalace = Boolean(user) && isHome && new URLSearchParams(location.search).has("quotes");
  const [homeSelection, setHomeSelection] = useState<{ locationKey: string; panel: HomePanel | null }>();
  // Folder setup can choose the initial Home panel, but bookmark selection
  // must stay dismissible so it can yield to Search or the reader's Work Info.
  const homePanel = homeSelection?.locationKey === location.key
    ? homeSelection.panel
    : new URLSearchParams(location.search).has("quotes") ? null
    : location.state?.openReleaseNotes ? "release-notes"
    : onboarding || location.state?.from || location.state?.openInbox || location.state?.openLocations || (location.state?.wallpaperAccountId === user?.id && location.state?.wallpaperKey) ? "inbox" : "search";
  const isInboxOpen = !isPalace && (isHome ? homePanel === "inbox" : inboxOpen);
  const isSearchOpen = !isPalace && (isHome ? homePanel === "search" : searchOpen);
  const isReleaseNotesOpen = isHome && !isPalace && homePanel === "release-notes";
  const selectHomePanel = useCallback((panel: HomePanel | null) => {
    setHomeSelection({ locationKey: location.key, panel });
  }, [location.key]);

  // The shared bookmark handoff may close an outgoing panel after the incoming
  // selection has committed. Only that panel can relinquish its selection.
  const closeHomePanel = useCallback((panel: HomePanel) => {
    setHomeSelection(current => {
      const selected = current?.locationKey === location.key ? current.panel : homePanel;
      return selected === panel ? { locationKey: location.key, panel: null } : current;
    });
  }, [location.key, homePanel]);

  const isDictOpen = Boolean(activeWorkId) && openDictionaryForWorkId === activeWorkId;
  const toggleDictionary = () => {
    setOpenDictionaryForWorkId((current) => current === activeWorkId ? null : activeWorkId);
  };

  const focusSearch = useCallback(() => {
    window.requestAnimationFrame(() => {
      document.getElementById("reader-search-input")?.focus({ preventScroll: true });
    });
  }, []);

  const openSearch = useCallback(() => {
    if (isPalace) { window.dispatchEvent(new Event("palace-open-search")); return; }
    if (isHome) selectHomePanel("search");
    else setSearchOpen(true);
    focusSearch();
  }, [focusSearch, isHome, isPalace, selectHomePanel]);

  const openProfile = useCallback(() => {
    if (isPalace) { navigate("/", { state: { openInbox: true } }); return; }
    if (isHome) selectHomePanel("inbox");
    else setInboxOpen(true);
  }, [isHome, isPalace, navigate, selectHomePanel]);

  const openReadingGuidePreferences = useCallback(() => {
    setProfileSelection(previous => ({
      key: location.key,
      section: "preferences",
      readingGuideRequest: (previous?.readingGuideRequest ?? 0) + 1,
    }));
    openProfile();
  }, [location.key, openProfile]);
  const canOpenReadingGuidePreferences = Boolean(user) && !onboarding;
  const outletContext = useMemo<ReaderLayoutOutletContext>(
    () => ({ setActiveWorkId, mobile, canRotateWallpaper, rotateWallpaper,
      openReadingGuidePreferences: canOpenReadingGuidePreferences ? openReadingGuidePreferences : undefined }),
    [setActiveWorkId, mobile, canRotateWallpaper, rotateWallpaper, canOpenReadingGuidePreferences, openReadingGuidePreferences],
  );

  useEffect(() => {
    const openSources = () => {
      setProfileSection("sources");
      openProfile();
    };
    const openLibrary = () => {
      setProfileSection("library");
      openProfile();
    };
    window.addEventListener("open-reader-inbox", openProfile);
    window.addEventListener("open-reader-sources", openSources);
    window.addEventListener("open-reader-library", openLibrary);
    return () => {
      window.removeEventListener("open-reader-inbox", openProfile);
      window.removeEventListener("open-reader-sources", openSources);
      window.removeEventListener("open-reader-library", openLibrary);
    };
  }, [openProfile, setProfileSection]);

  const messagesOpen = isInboxOpen && profileSection === "messages";
  // The unread-count endpoint is the sole badge publisher. List responses and
  // mutation responses only invalidate it, never race to publish counts.
  useEffect(() => {
    if (!user) { setUnreadInboxCount(0); return; }
    let controller: AbortController | undefined;
    async function refresh() {
      if (!isCurrentAccountScope(scope)) return;
      controller?.abort();
      const flight = createAccountController(scope);
      controller = flight;
      const current = () => !flight.signal.aborted && controller === flight && isCurrentAccountScope(scope);
      try {
        const res = await request("/api/inbox/unread-count", { signal: flight.signal });
        const data = await readJsonSafe<{ unread_count?: number; error?: string }>(res);
        if (!current()) return;
        if (!res.ok || typeof data?.unread_count !== "number") throw new Error(getApiErrorMessage(data, "Couldn’t load inbox count."));
        setUnreadInboxCount(data.unread_count);
      } catch (error) {
        if (current()) console.error("Failed to refresh inbox count", error);
      }
    }
    const invalidate = () => { void refresh(); };
    window.addEventListener(INBOX_CHANGED_EVENT, invalidate);
    invalidate();
    return () => {
      window.removeEventListener(INBOX_CHANGED_EVENT, invalidate);
      controller?.abort();
    };
  }, [user, scope, location.pathname, messagesOpen]);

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
      if (!activeWorkId) return;
      const customEvent = event as CustomEvent<{ query?: string } | string>;
      const rawDetail = customEvent.detail;
      const query = typeof rawDetail === "string"
        ? rawDetail.trim()
        : rawDetail?.query?.trim() || "";
      if (!query) return;
      if (!user) {
        window.dispatchEvent(new Event("open-reader-inbox"));
        return;
      }
      setDictionaryLookup((current) => ({ token: (current?.token ?? 0) + 1, query }));
      setOpenDictionaryForWorkId(activeWorkId);
    };

    window.addEventListener("open-dictionary", handleOpenDictionary);
    return () =>
      window.removeEventListener("open-dictionary", handleOpenDictionary);
  }, [activeWorkId, user]);

  // 3. Global Shortcuts (Escape to close modals / Cmd+K to search)
  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      // Cmd + K -> Global Search
      if (e.metaKey && !e.ctrlKey && !e.altKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        openSearch();
        return;
      }

      // Escape -> Smart Back / Close UI
      if (e.key === "Escape") {
        if (isPalace) { window.dispatchEvent(new Event("palace-escape")); return; }
        if (isHome) {
          selectHomePanel(null);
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

        navigate(-1);
      }
    };

    window.addEventListener("keydown", handleGlobalKeyDown);
    return () => window.removeEventListener("keydown", handleGlobalKeyDown);
  }, [navigate, isHome, isPalace, isDictOpen, isSearchOpen, isInboxOpen, openSearch, selectHomePanel]);

  return (
    <div className="reader-layout" data-wallpaper-ready={wallpaperReady || undefined}>
      {wallpaperLayer}
      {!isPalace && user && activeWorkId && (
        <DictionaryDrawer
          key={activeWorkId}
          workId={activeWorkId}
          isOpen={isDictOpen}
          onToggle={toggleDictionary}
          lookupRequest={dictionaryLookup}
        />
      )}

      {isHome && !isPalace && (
        <SlidePanel
          kind="release-notes"
          mode={isReleaseNotesOpen ? "open" : "closed"}
          onToggle={() => isReleaseNotesOpen ? closeHomePanel("release-notes") : selectHomePanel("release-notes")}
          onClose={() => closeHomePanel("release-notes")}
        >
          <ReleaseNotesPanel />
        </SlidePanel>
      )}

      {!isPalace && <>
      <SearchDrawer
        isOpen={isSearchOpen}
        onToggle={() => {
          if (!isSearchOpen) openSearch();
          else if (isHome) closeHomePanel("search");
          else setSearchOpen(false);
        }}
        onClose={isHome ? () => closeHomePanel("search") : () => setSearchOpen(false)}
        query={searchQuery}
        onQueryChange={setSearchQuery}
      />

      <SlidePanel
        kind="inbox"
        size="standard"
        mode={isInboxOpen ? "open" : "closed"}
        onToggle={() => {
          if (isHome) {
            if (isInboxOpen) closeHomePanel("inbox");
            else selectHomePanel("inbox");
          }
          else setInboxOpen((open) => !open);
        }}
        onClose={isHome ? () => closeHomePanel("inbox") : () => setInboxOpen(false)}
        label={user ? "Profile" : "Sign in"}
        icon="person"
        hasUnread={Boolean(user) && unreadInboxCount > 0}
      >
        {user ? (
          <ProfileDrawer
            key={user.id}
            user={user}
            isOpen={isInboxOpen}
            section={profileSection}
            readingGuideRequest={profileSelection?.key === location.key ? profileSelection.readingGuideRequest : undefined}
            select={setProfileSection}
            onClose={isHome ? () => closeHomePanel("inbox") : () => setInboxOpen(false)}
            onClosePreferences={isHome ? () => closeHomePanel("inbox") : () => setInboxOpen(false)}
            workId={workId}
            locationsError={location.state?.openLocations ? location.state?.dropboxError : undefined}
            homeWallpaperRevision={homeWallpaperRevision}
            onSelectWallpaper={selectWallpaper}
            onOpenQuotes={() => {
              if (isHome && new URLSearchParams(location.search).has("quotes")) selectHomePanel(null);
              else navigate("/?quotes=1");
            }}
            onSignOut={() => { setProfileSection("profile"); openProfile(); logout(); }}
          />
        ) : (
          <GuestInbox isOpen={isInboxOpen} />
        )}
      </SlidePanel>
      </>}

      <main className="reader-layout__content">
        {/* A lazy destination must not suspend the persistent bookmark rail. */}
        <Suspense fallback={null}>
          <Outlet context={outletContext} />
        </Suspense>
      </main>
    </div>
  );
}
