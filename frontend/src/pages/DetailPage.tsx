import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useLocation, useNavigate, useParams, Link } from "react-router-dom";
import type { Work } from "../types";

import { AppIcon } from "../components/AppIcon";
import { ProgressBar } from "../components/ProgressBar";
import { FinderButton } from "../components/FinderButton";
import { QuoteConversationWorkspace } from "../components/QuoteConversationWorkspace";
import { ReaderSlidePanel } from "../components/ReaderEdgeBookmarks";
import { DetailActionPanel } from "../components/detail/DetailActionPanel";
import { DetailDropboxLinkModal } from "../components/detail/DetailDropboxLinkModal";
import { DetailFileUploadModal } from "../components/detail/DetailFileUploadModal";
import {
  MetadataDropdown,
  MetadataDropdownItem,
  MetadataPill,
  MetadataPillSegment,
  MetadataPillWrap,
} from "../components/Metadata";
import { Modal } from "../components/Modal";
import { useAuth } from "../components/AuthContext";
import { useDetailPage } from "../hooks/useDetailPage";
import {
  createWork,
  updateWorkAuthors,
  updateWorkPageCount,
  updateWorkTags,
  updateWorkTitle,
} from "../services/detailPageService";
import { formatTagLabel, isGenreTag } from "../utils/tags";
import { showToast } from "../utils/toast";

import "./DetailPage.css";

const MIN_CONVERSATION_WIDTH = 430;

interface Props {
  workId: string;
  initialWork?: Work;
  useEntrySharedLayout?: boolean;
  initialConversationQuoteId?: number | null;
}

interface TagDraft {
  id: string;
  value: string;
  isGenre: boolean;
}

interface AuthorDraft {
  id: string;
  value: string;
}

interface ReadingFocusSettings {
  enabled: boolean;
  maskColor: string;
  maskOpacity: number;
  focusTopRatio: number;
  focusHeightRatio: number;
}

interface QuoteConversationDraftIntent {
  token: number;
  quote: string;
  tool?: "analyze" | "translate";
}

const READING_FOCUS_STORAGE_KEY = "detail-reading-focus-settings";
const CHROME_PDF_TOOLBAR_RESERVE_PX = 56;
const MIN_READING_FOCUS_HEIGHT_RATIO = 0.12;
const MAX_READING_FOCUS_HEIGHT_RATIO = 0.7;
const DEFAULT_READING_FOCUS_SETTINGS: ReadingFocusSettings = {
  enabled: false,
  maskColor: "#000000",
  maskOpacity: 0.72,
  focusTopRatio: 0.38,
  focusHeightRatio: 0.24,
};
const READING_FOCUS_PREVIEW_TEXT = [
  "When in the Course of human events, it becomes necessary for one people to dissolve the political bands which have connected them with another, and to assume among the powers of the earth, the separate and equal station to which the Laws of Nature and of Nature's God entitle them, a decent respect to the opinions of mankind requires that they should declare the causes which impel them to the separation.",
  "We hold these truths to be self-evident, that all men are created equal, that they are endowed by their Creator with certain unalienable Rights, that among these are Life, Liberty and the pursuit of Happiness.",
];

function clampNumber(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function sanitizeReadingFocusSettings(
  settings: ReadingFocusSettings,
): ReadingFocusSettings {
  const normalizedColor = /^#[0-9a-f]{6}$/i.test(settings.maskColor)
    ? settings.maskColor
    : DEFAULT_READING_FOCUS_SETTINGS.maskColor;
  const normalizedHeightRatio = clampNumber(
    Number.isFinite(settings.focusHeightRatio)
      ? settings.focusHeightRatio
      : DEFAULT_READING_FOCUS_SETTINGS.focusHeightRatio,
    MIN_READING_FOCUS_HEIGHT_RATIO,
    MAX_READING_FOCUS_HEIGHT_RATIO,
  );
  const normalizedTopRatio = clampNumber(
    Number.isFinite(settings.focusTopRatio)
      ? settings.focusTopRatio
      : DEFAULT_READING_FOCUS_SETTINGS.focusTopRatio,
    0,
    1 - normalizedHeightRatio,
  );

  return {
    enabled: settings.enabled,
    maskColor: normalizedColor,
    maskOpacity: clampNumber(settings.maskOpacity, 0, 1),
    focusTopRatio: normalizedTopRatio,
    focusHeightRatio: normalizedHeightRatio,
  };
}

function loadReadingFocusSettings(): ReadingFocusSettings {
  if (typeof window === "undefined") {
    return DEFAULT_READING_FOCUS_SETTINGS;
  }

  try {
    const raw = window.localStorage.getItem(READING_FOCUS_STORAGE_KEY);
    if (!raw) return DEFAULT_READING_FOCUS_SETTINGS;

    return sanitizeReadingFocusSettings({
      ...DEFAULT_READING_FOCUS_SETTINGS,
      ...JSON.parse(raw),
    });
  } catch {
    return DEFAULT_READING_FOCUS_SETTINGS;
  }
}

function hexToRgba(hex: string, opacity: number) {
  const normalized = hex.replace("#", "");
  const r = Number.parseInt(normalized.slice(0, 2), 16);
  const g = Number.parseInt(normalized.slice(2, 4), 16);
  const b = Number.parseInt(normalized.slice(4, 6), 16);

  return `rgba(${r}, ${g}, ${b}, ${clampNumber(opacity, 0, 1)})`;
}

function getPdfViewerToolbarReserve(): number {
  if (typeof navigator === "undefined") {
    return CHROME_PDF_TOOLBAR_RESERVE_PX;
  }

  const userAgent = navigator.userAgent;
  const isSafari =
    /Safari/i.test(userAgent) &&
    !/Chrome|Chromium|CriOS|Edg|OPR|OPiOS|FxiOS/i.test(userAgent);

  return isSafari ? 0 : CHROME_PDF_TOOLBAR_RESERVE_PX;
}

function buildTagDrafts(tags: string[]): TagDraft[] {
  return tags.map((tag, index) => ({
    id: `${tag}-${index}`,
    value: formatTagLabel(tag),
    isGenre: isGenreTag(tag),
  }));
}

function normalizeTagValue(tag: TagDraft): string {
  const trimmed = tag.value.trim().toLowerCase();
  if (!trimmed) return "";

  if (tag.isGenre) {
    return `genre:${trimmed.replace(/\s+/g, "-")}`;
  }

  return trimmed;
}

function buildAuthorDrafts(authors: string[]): AuthorDraft[] {
  return authors.map((author, index) => ({
    id: `${author}-${index}`,
    value: author,
  }));
}

function parseDraftList(value: string): string[] {
  return value
    .split(/[\n,]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

export function DetailPageWrapper() {
  const { id, quoteId } = useParams<{ id: string; quoteId?: string }>();
  const location = useLocation();
  const initialWork = location.state?.work as Work | undefined;
  const useEntrySharedLayout = location.state?.from === "search-drawer";
  const parsedQuoteId = quoteId ? Number.parseInt(quoteId, 10) : null;
  const initialConversationQuoteId =
    parsedQuoteId && Number.isInteger(parsedQuoteId) && parsedQuoteId > 0
      ? parsedQuoteId
      : null;

  return (
    <DetailPage
      key={id}
      workId={id || ""}
      initialWork={initialWork}
      useEntrySharedLayout={useEntrySharedLayout}
      initialConversationQuoteId={initialConversationQuoteId}
    />
  );
}

function DetailPage({
  workId,
  initialWork,
  initialConversationQuoteId = null,
}: Props) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const detail = useDetailPage({ workId, initialWork });
  const [narrowReader, setNarrowReader] = useState(false);
  const isDraftConversationRequested = detail.isAddQuoteModalOpen;
  const draftConversationQuote = detail.addQuoteWithTool.quote;
  const draftConversationTool = detail.addQuoteWithTool.tool;

  const pdfFrameWrapperRef = useRef<HTMLDivElement | null>(null);
  const conversationPanelRef = useRef<HTMLElement | null>(null);
  const conversationMeasureRef = useRef<HTMLSpanElement | null>(null);
  const readingFocusPreviewRef = useRef<HTMLDivElement | null>(null);
  const authorDropdownRef = useRef<HTMLDivElement | null>(null);
  const tagDropdownRef = useRef<HTMLDivElement | null>(null);
  const [isAuthorsModalOpen, setIsAuthorsModalOpen] = useState(false);
  const [isAuthorDropdownOpen, setIsAuthorDropdownOpen] = useState(false);
  const [isTagsModalOpen, setIsTagsModalOpen] = useState(false);
  const [isTagDropdownOpen, setIsTagDropdownOpen] = useState(false);
  const [isTitleModalOpen, setIsTitleModalOpen] = useState(false);
  const [isPageCountModalOpen, setIsPageCountModalOpen] = useState(false);
  const [isReadingFocusOpen, setIsReadingFocusOpen] = useState(false);
  const [workIdDraft, setWorkIdDraft] = useState("");
  const [titleDraft, setTitleDraft] = useState("");
  const [pageCountDraft, setPageCountDraft] = useState("");
  const [authorDrafts, setAuthorDrafts] = useState<AuthorDraft[]>([]);
  const [tagDrafts, setTagDrafts] = useState<TagDraft[]>([]);
  const [editingAuthorId, setEditingAuthorId] = useState<string | null>(null);
  const [editingTagId, setEditingTagId] = useState<string | null>(null);
  const [isSavingAuthors, setIsSavingAuthors] = useState(false);
  const [isSavingTags, setIsSavingTags] = useState(false);
  const [isSavingTitle, setIsSavingTitle] = useState(false);
  const [isSavingPageCount, setIsSavingPageCount] = useState(false);
  const [missingWorkTitleDraft, setMissingWorkTitleDraft] = useState("");
  const [missingWorkPageCountDraft, setMissingWorkPageCountDraft] =
    useState("0");
  const [missingWorkAuthorsDraft, setMissingWorkAuthorsDraft] = useState("");
  const [missingWorkTagsDraft, setMissingWorkTagsDraft] = useState("");
  const [isCreatingMissingWork, setIsCreatingMissingWork] = useState(false);
  const [readingFocusSettings, setReadingFocusSettings] = useState(
    loadReadingFocusSettings,
  );
  const [readingFocusDraft, setReadingFocusDraft] = useState(
    loadReadingFocusSettings,
  );
  const [conversationDraftIntent, setConversationDraftIntent] =
    useState<QuoteConversationDraftIntent | null>(null);
  const [conversationPlacement, setConversationPlacement] = useState<
    "inline" | "collapsed" | "bookmark"
  >("inline");

  const [pdfFrameHeight, setPdfFrameHeight] = useState(0);
  const [readingFocusPreviewHeight, setReadingFocusPreviewHeight] = useState(0);
  const isAdmin = user?.role === "admin";
  const pdfToolbarReserve = getPdfViewerToolbarReserve();

  useEffect(() => {
    setConversationDraftIntent(null);
    setConversationPlacement("inline");
  }, [workId]);

  const revealConversations = useCallback(() => {
    const width = conversationMeasureRef.current?.getBoundingClientRect().width ?? Infinity;
    const useBookmark = width < MIN_CONVERSATION_WIDTH;
    setConversationPlacement((placement) =>
      !useBookmark && placement === "inline" ? "inline" : "bookmark",
    );
  }, []);

  useEffect(() => {
    if (!isDraftConversationRequested) {
      return;
    }

    setConversationDraftIntent({
      token: Date.now(),
      quote: draftConversationQuote || "",
      tool: draftConversationTool,
    });
    revealConversations();
  }, [
    draftConversationQuote,
    draftConversationTool,
    isDraftConversationRequested,
    revealConversations,
  ]);

  const openSearchDrawer = (query: string) => {
    window.dispatchEvent(
      new CustomEvent("open-search-drawer", {
        detail: { query },
      }),
    );
  };

  const {
    work,
    loading,
    notFound,
    read,
    liked,
    shelved,
    isSavingProgress,
    viewerInitialUrl,
    selectedPdfUrl,
    dropboxUrl,
    isFinderDropdownOpen,
    finderFiles,
    isActionDrawerOpen,
    displayRating,
    displayQuotes,
    fetchData,
    toggleActionDrawer,
    closeActionDrawer,
    toggleAction,
    handleStarMouseMove,
    handleStarClick,
    setHoverRating,
    saveProgressPage,
    triggerClipboardQuoteCapture,
    toggleFinderFiles,
    selectPdf,
    openDropboxLinkModal,
    openUploadModal,
    isDropboxLinkModalOpen,
    dropboxLinkDraft,
    dropboxLinkError,
    isDropboxSaving,
    handleDropboxLinkChange,
    handleDropboxLinkSubmit,
    closeDropboxLinkModal,
    isUploadModalOpen,
    uploadModalVersion,
    uploadError,
    isUploadingFile,
    closeUploadModal,
    handleWorkFileUpload,
  } = detail;
  const hasPdf = Boolean(viewerInitialUrl);
  const readerReady = !loading && Boolean(work);

  useLayoutEffect(() => {
    const measurement = conversationMeasureRef.current;
    const split = measurement?.parentElement;
    if (!readerReady || !measurement || !split) return;

    const updatePlacement = () => {
      split.style.setProperty("--detail-reader-width", split.getBoundingClientRect().width + "px");
      setNarrowReader(measurement.getBoundingClientRect().width < MIN_CONVERSATION_WIDTH);
    };

    updatePlacement();
    const observer = new ResizeObserver(updatePlacement);
    observer.observe(measurement);
    return () => observer.disconnect();
  }, [readerReady]);

  const isMainVisible = !narrowReader && conversationPlacement === "inline";
  const isConversationBookmarkOpen = conversationPlacement === "bookmark";

  const collapseConversations = useCallback(() => {
    setConversationPlacement("collapsed");
    window.requestAnimationFrame(() => {
      document.getElementById("reader-conversation-bookmark")?.focus({ preventScroll: true });
    });
  }, []);

  const toggleConversationBookmark = () => {
    if (isConversationBookmarkOpen) {
      collapseConversations();
      return;
    }
    setConversationPlacement("bookmark");
  };

  const dockConversations = () => {
    setConversationPlacement("inline");
    conversationPanelRef.current?.focus({ preventScroll: true });
  };

  useEffect(() => {
    if (isConversationBookmarkOpen) {
      conversationPanelRef.current?.focus({ preventScroll: true });
    }
  }, [isConversationBookmarkOpen]);

  const readingFocusOverlayColor = hexToRgba(
    readingFocusSettings.maskColor,
    readingFocusSettings.maskOpacity,
  );
  const previewReadingFocusOverlayColor = hexToRgba(
    readingFocusDraft.maskColor,
    readingFocusDraft.maskOpacity,
  );
  const effectiveToolbarHeight = clampNumber(
    pdfToolbarReserve,
    0,
    pdfFrameHeight,
  );
  const availableFocusHeight = Math.max(
    0,
    pdfFrameHeight - effectiveToolbarHeight,
  );
  const effectiveFocusHeight =
    availableFocusHeight <= 0
      ? 0
      : availableFocusHeight * readingFocusSettings.focusHeightRatio;
  const effectiveFocusTop =
    availableFocusHeight <= 0
      ? effectiveToolbarHeight
      : effectiveToolbarHeight +
        availableFocusHeight * readingFocusSettings.focusTopRatio;
  const effectiveFocusBottom = Math.max(
    0,
    pdfFrameHeight - effectiveFocusTop - effectiveFocusHeight,
  );
  const isReadingFocusVisible =
    hasPdf &&
    readingFocusSettings.enabled &&
    pdfFrameHeight > effectiveToolbarHeight;
  const previewToolbarHeight = clampNumber(
    pdfFrameHeight > 0 && readingFocusPreviewHeight > 0
      ? (effectiveToolbarHeight / pdfFrameHeight) * readingFocusPreviewHeight
      : 0,
    0,
    readingFocusPreviewHeight,
  );
  const previewAvailableFocusHeight = Math.max(
    0,
    readingFocusPreviewHeight - previewToolbarHeight,
  );
  const previewFocusTop =
    previewAvailableFocusHeight <= 0
      ? previewToolbarHeight
      : previewToolbarHeight +
        previewAvailableFocusHeight * readingFocusDraft.focusTopRatio;
  const previewFocusHeight =
    previewAvailableFocusHeight <= 0
      ? 0
      : previewAvailableFocusHeight * readingFocusDraft.focusHeightRatio;
  const previewFocusBottom = Math.max(
    0,
    readingFocusPreviewHeight - previewFocusTop - previewFocusHeight,
  );

  useEffect(() => {
    window.localStorage.setItem(
      READING_FOCUS_STORAGE_KEY,
      JSON.stringify(readingFocusSettings),
    );
  }, [readingFocusSettings]);

  useEffect(() => {
    if (!hasPdf || !pdfFrameWrapperRef.current) {
      setPdfFrameHeight(0);
      return;
    }

    const element = pdfFrameWrapperRef.current;
    const updateHeight = () => {
      setPdfFrameHeight(element.clientHeight);
    };

    updateHeight();

    const observer = new ResizeObserver(updateHeight);
    observer.observe(element);

    return () => observer.disconnect();
  }, [hasPdf]);

  useEffect(() => {
    if (!isReadingFocusOpen || !readingFocusPreviewRef.current) {
      setReadingFocusPreviewHeight(0);
      return;
    }

    const element = readingFocusPreviewRef.current;
    const updateHeight = () => {
      setReadingFocusPreviewHeight(element.clientHeight);
    };

    updateHeight();

    const observer = new ResizeObserver(updateHeight);
    observer.observe(element);

    return () => observer.disconnect();
  }, [isReadingFocusOpen]);

  useEffect(() => {
    if (!hasPdf) setIsReadingFocusOpen(false);
  }, [hasPdf]);

  useEffect(() => {
    if (!work) return;
    setAuthorDrafts(buildAuthorDrafts(work.authors || []));
    setEditingAuthorId(null);
    setIsAuthorDropdownOpen(false);
    setTagDrafts(buildTagDrafts(work.tags || []));
    setEditingTagId(null);
    setIsTagDropdownOpen(false);
    setWorkIdDraft(work.id || "");
    setTitleDraft(work.title || "");
    setPageCountDraft(String(work.page_count || 0));
  }, [work]);

  useEffect(() => {
    if (!notFound) return;

    setMissingWorkTitleDraft("");
    setMissingWorkPageCountDraft("0");
    setMissingWorkAuthorsDraft("");
    setMissingWorkTagsDraft("");
  }, [notFound, workId]);

  useEffect(() => {
    if (!isAuthorDropdownOpen) return;

    const handlePointerDown = (event: MouseEvent) => {
      if (
        authorDropdownRef.current &&
        !authorDropdownRef.current.contains(event.target as Node)
      ) {
        setIsAuthorDropdownOpen(false);
      }
    };

    document.addEventListener("mousedown", handlePointerDown);
    return () => document.removeEventListener("mousedown", handlePointerDown);
  }, [isAuthorDropdownOpen]);

  useEffect(() => {
    if (!isTagDropdownOpen) return;

    const handlePointerDown = (event: MouseEvent) => {
      if (
        tagDropdownRef.current &&
        !tagDropdownRef.current.contains(event.target as Node)
      ) {
        setIsTagDropdownOpen(false);
      }
    };

    document.addEventListener("mousedown", handlePointerDown);
    return () => document.removeEventListener("mousedown", handlePointerDown);
  }, [isTagDropdownOpen]);

  useEffect(() => {
    const handleAppEscape = (event: Event) => {
      if (isActionDrawerOpen) {
        closeActionDrawer();
        event.preventDefault();
        return;
      }

      if (isReadingFocusOpen) {
        setIsReadingFocusOpen(false);
        event.preventDefault();
        return;
      }

      if (isConversationBookmarkOpen) {
        collapseConversations();
        event.preventDefault();
        return;
      }

      if (hasPdf) {
        event.preventDefault();
      }
    };

    window.addEventListener("app-escape", handleAppEscape);
    return () => window.removeEventListener("app-escape", handleAppEscape);
  }, [closeActionDrawer, collapseConversations, isActionDrawerOpen, isConversationBookmarkOpen, hasPdf, isReadingFocusOpen]);

  const openTagsModal = () => {
    if (!work) return;
    setTagDrafts(buildTagDrafts(work.tags || []));
    setEditingTagId(null);
    setIsTagsModalOpen(true);
  };

  const closeTagsModal = () => {
    if (!work) return;
    if (isSavingTags) return;
    setTagDrafts(buildTagDrafts(work.tags || []));
    setEditingTagId(null);
    setIsTagsModalOpen(false);
  };

  const openAuthorsModal = () => {
    if (!work) return;
    setAuthorDrafts(buildAuthorDrafts(work.authors || []));
    setEditingAuthorId(null);
    setIsAuthorsModalOpen(true);
  };

  const closeAuthorsModal = () => {
    if (!work || isSavingAuthors) return;
    setAuthorDrafts(buildAuthorDrafts(work.authors || []));
    setEditingAuthorId(null);
    setIsAuthorsModalOpen(false);
  };

  const addAuthorDraft = () => {
    const draft: AuthorDraft = {
      id: `new-author-${Date.now()}`,
      value: "",
    };
    setAuthorDrafts((prev) => [...prev, draft]);
    setEditingAuthorId(draft.id);
  };

  const updateAuthorDraftValue = (authorId: string, value: string) => {
    setAuthorDrafts((prev) =>
      prev.map((author) =>
        author.id === authorId ? { ...author, value } : author,
      ),
    );
  };

  const removeAuthorDraft = (authorId: string) => {
    setAuthorDrafts((prev) => prev.filter((author) => author.id !== authorId));
    setEditingAuthorId((current) => (current === authorId ? null : current));
  };

  const addTagDraft = () => {
    const draft: TagDraft = {
      id: `new-${Date.now()}`,
      value: "",
      isGenre: false,
    };
    setTagDrafts((prev) => [...prev, draft]);
    setEditingTagId(draft.id);
  };

  const updateTagDraftValue = (tagId: string, value: string) => {
    setTagDrafts((prev) =>
      prev.map((tag) => (tag.id === tagId ? { ...tag, value } : tag)),
    );
  };

  const removeTagDraft = (tagId: string) => {
    setTagDrafts((prev) => prev.filter((tag) => tag.id !== tagId));
    setEditingTagId((current) => (current === tagId ? null : current));
  };

  const handleSaveTags = async () => {
    if (!work) return;
    const normalizedTags = tagDrafts.map(normalizeTagValue).filter(Boolean);
    const uniqueTags = Array.from(new Set(normalizedTags));

    if (normalizedTags.length !== uniqueTags.length) {
      showToast("Tags must be unique.", { tone: "error" });
      return;
    }

    setIsSavingTags(true);

    try {
      await updateWorkTags(work, uniqueTags);
      await fetchData();
      setIsTagsModalOpen(false);
      setEditingTagId(null);
      showToast("Tags updated.", { tone: "success" });
    } catch (error) {
      showToast(
        error instanceof Error ? error.message : "Failed to update tags.",
        { tone: "error" },
      );
    } finally {
      setIsSavingTags(false);
    }
  };

  const handleSaveAuthors = async () => {
    if (!work) return;

    const normalizedAuthors = authorDrafts
      .map((author) => author.value.trim())
      .filter(Boolean);
    const uniqueAuthors = Array.from(
      new Map(
        normalizedAuthors.map((author) => [author.toLowerCase(), author]),
      ).values(),
    );

    if (normalizedAuthors.length !== uniqueAuthors.length) {
      showToast("Authors must be unique.", { tone: "error" });
      return;
    }

    setIsSavingAuthors(true);

    try {
      await updateWorkAuthors(work, uniqueAuthors);
      await fetchData();
      setIsAuthorsModalOpen(false);
      setEditingAuthorId(null);
      showToast("Authors updated.", { tone: "success" });
    } catch (error) {
      showToast(
        error instanceof Error ? error.message : "Failed to update authors.",
        { tone: "error" },
      );
    } finally {
      setIsSavingAuthors(false);
    }
  };

  const openPageCountModal = () => {
    if (!work) return;
    setPageCountDraft(String(work.page_count || 0));
    setIsPageCountModalOpen(true);
  };

  const openTitleModal = () => {
    if (!work) return;
    setWorkIdDraft(work.id || "");
    setTitleDraft(work.title || "");
    setIsTitleModalOpen(true);
  };

  const closeTitleModal = () => {
    if (!work || isSavingTitle) return;
    setWorkIdDraft(work.id || "");
    setTitleDraft(work.title || "");
    setIsTitleModalOpen(false);
  };

  const handleSaveTitle = async () => {
    if (!work) return;

    const nextId = workIdDraft.trim();
    const nextTitle = titleDraft.trim();
    if (!nextId) {
      showToast("Work ID is required.", { tone: "error" });
      return;
    }
    if (!nextTitle) {
      showToast("Title is required.", { tone: "error" });
      return;
    }

    setIsSavingTitle(true);

    try {
      await updateWorkTitle(work, nextTitle, nextId);
      setIsTitleModalOpen(false);
      if (nextId !== work.id) {
        navigate(`/work/${encodeURIComponent(nextId)}`, {
          replace: true,
          state: {
            work: {
              ...work,
              id: nextId,
              title: nextTitle,
            },
          },
        });
      } else {
        await fetchData();
      }
      showToast("Work metadata updated.", { tone: "success" });
    } catch (error) {
      showToast(
        error instanceof Error ? error.message : "Failed to update work.",
        { tone: "error" },
      );
    } finally {
      setIsSavingTitle(false);
    }
  };

  const closePageCountModal = () => {
    if (!work || isSavingPageCount) return;
    setPageCountDraft(String(work.page_count || 0));
    setIsPageCountModalOpen(false);
  };

  const handleSavePageCount = async () => {
    if (!work) return;

    const nextPageCount = Number(pageCountDraft.trim());
    if (!Number.isInteger(nextPageCount) || nextPageCount < 0) {
      showToast("Page count must be a non-negative whole number.", {
        tone: "error",
      });
      return;
    }

    setIsSavingPageCount(true);

    try {
      await updateWorkPageCount(work, nextPageCount);
      await fetchData();
      setIsPageCountModalOpen(false);
      showToast("Page count updated.", { tone: "success" });
    } catch (error) {
      showToast(
        error instanceof Error ? error.message : "Failed to update page count.",
        { tone: "error" },
      );
    } finally {
      setIsSavingPageCount(false);
    }
  };

  const handleAdjustPageCount = (delta: number) => {
    setPageCountDraft((current) => {
      const parsed = Number(current.trim());
      const baseValue =
        Number.isFinite(parsed) && parsed >= 0 ? Math.floor(parsed) : 0;
      return String(Math.max(0, baseValue + delta));
    });
  };

  const setReadingFocusDraftWindow = useCallback(
    (nextTopRatio: number, nextHeightRatio: number) => {
      setReadingFocusDraft((current) =>
        sanitizeReadingFocusSettings({
          ...current,
          focusTopRatio: nextTopRatio,
          focusHeightRatio: nextHeightRatio,
        }),
      );
    },
    [],
  );

  const startReadingFocusPreviewDrag = useCallback(
    (
      event: React.PointerEvent<HTMLElement>,
      mode: "move" | "resize-top" | "resize-bottom",
    ) => {
      if (!readingFocusDraft.enabled || !readingFocusPreviewRef.current) {
        return;
      }

      if (event.button !== 0 || !event.isPrimary) {
        return;
      }

      event.preventDefault();

      const previewElement = readingFocusPreviewRef.current;
      const usableHeight = Math.max(
        previewElement.clientHeight - previewToolbarHeight,
        1,
      );
      const minWindowHeight = usableHeight * MIN_READING_FOCUS_HEIGHT_RATIO;
      const startY = event.clientY;
      const startTop = usableHeight * readingFocusDraft.focusTopRatio;
      const startHeight = usableHeight * readingFocusDraft.focusHeightRatio;
      const startBottom = startTop + startHeight;

      const handlePointerMove = (moveEvent: PointerEvent) => {
        const deltaY = moveEvent.clientY - startY;

        if (mode === "move") {
          const nextTop = clampNumber(
            startTop + deltaY,
            0,
            usableHeight - startHeight,
          );
          setReadingFocusDraftWindow(
            nextTop / usableHeight,
            startHeight / usableHeight,
          );
          return;
        }

        if (mode === "resize-top") {
          const nextTop = clampNumber(
            startTop + deltaY,
            0,
            startBottom - minWindowHeight,
          );
          const nextHeight = startBottom - nextTop;
          setReadingFocusDraftWindow(
            nextTop / usableHeight,
            nextHeight / usableHeight,
          );
          return;
        }

        const nextBottom = clampNumber(
          startBottom + deltaY,
          startTop + minWindowHeight,
          usableHeight,
        );
        const nextHeight = nextBottom - startTop;
        setReadingFocusDraftWindow(
          startTop / usableHeight,
          nextHeight / usableHeight,
        );
      };

      const handlePointerUp = () => {
        window.removeEventListener("pointermove", handlePointerMove);
        window.removeEventListener("pointerup", handlePointerUp);
        window.removeEventListener("pointercancel", handlePointerUp);
      };

      window.addEventListener("pointermove", handlePointerMove);
      window.addEventListener("pointerup", handlePointerUp);
      window.addEventListener("pointercancel", handlePointerUp);
    },
    [
      previewToolbarHeight,
      readingFocusDraft.enabled,
      readingFocusDraft.focusHeightRatio,
      readingFocusDraft.focusTopRatio,
      setReadingFocusDraftWindow,
    ],
  );

  const openReadingFocusPanel = () => {
    setReadingFocusDraft(readingFocusSettings);
    setIsReadingFocusOpen(true);
  };

  const closeReadingFocusPanel = () => {
    setReadingFocusDraft(readingFocusSettings);
    setIsReadingFocusOpen(false);
  };

  const handleSaveReadingFocus = () => {
    setReadingFocusSettings(sanitizeReadingFocusSettings(readingFocusDraft));
    setIsReadingFocusOpen(false);
    showToast("Reading focus updated.", { tone: "success" });
  };

  const handleCreateMissingWork = async () => {
    const title = missingWorkTitleDraft.trim();
    const pageCount = Number.parseInt(missingWorkPageCountDraft.trim(), 10);

    if (!title) {
      showToast("Title is required.", { tone: "error" });
      return;
    }

    if (!Number.isInteger(pageCount) || pageCount < 0) {
      showToast("Page count must be a non-negative whole number.", {
        tone: "error",
      });
      return;
    }

    setIsCreatingMissingWork(true);

    try {
      await createWork({
        id: workId,
        title,
        page_count: pageCount,
        authors: parseDraftList(missingWorkAuthorsDraft),
        tags: parseDraftList(missingWorkTagsDraft),
      });
      await fetchData();
      showToast("Work created.", { tone: "success" });
    } catch (error) {
      showToast(
        error instanceof Error ? error.message : "Failed to create work.",
        { tone: "error" },
      );
    } finally {
      setIsCreatingMissingWork(false);
    }
  };

  if (loading) return null;

  if (!work) {
    return (
      <div className="detail-page">
        <div className="detail-split-view-container detail-split-view-container--centered">
          <div className="detail-main-content-pane">
            <section className="detail-missing-work">
              <p className="detail-label">Missing work</p>
              <h1 className="detail-title detail-missing-work__title">
                {isAdmin ? "Create this work" : "Work not found"}
              </h1>

              {isAdmin && notFound ? (
                <div className="detail-missing-work__form">
                  <label className="detial-page-modal__field">
                    <span className="detail-label">Work ID</span>
                    <input className="detail-input" value={workId} readOnly />
                  </label>

                  <label className="detial-page-modal__field">
                    <span className="detail-label">Title</span>
                    <input
                      className="detail-input"
                      value={missingWorkTitleDraft}
                      onChange={(event) =>
                        setMissingWorkTitleDraft(event.target.value)
                      }
                      placeholder="Untitled work"
                    />
                  </label>

                  <label className="detial-page-modal__field">
                    <span className="detail-label">Page count</span>
                    <input
                      className="detail-input"
                      inputMode="numeric"
                      value={missingWorkPageCountDraft}
                      onChange={(event) =>
                        setMissingWorkPageCountDraft(event.target.value)
                      }
                      placeholder="0"
                    />
                  </label>

                  <label className="detial-page-modal__field">
                    <span className="detail-label">Authors</span>
                    <textarea
                      className="detail-input detail-missing-work__textarea"
                      value={missingWorkAuthorsDraft}
                      onChange={(event) =>
                        setMissingWorkAuthorsDraft(event.target.value)
                      }
                      placeholder="Comma or line separated"
                    />
                  </label>

                  <label className="detial-page-modal__field">
                    <span className="detail-label">Tags</span>
                    <textarea
                      className="detail-input detail-missing-work__textarea"
                      value={missingWorkTagsDraft}
                      onChange={(event) =>
                        setMissingWorkTagsDraft(event.target.value)
                      }
                      placeholder="Comma or line separated"
                    />
                  </label>

                  <div className="detail-form-actions">
                    <button
                      type="button"
                      className="detail-btn detail-btn--cancel"
                      onClick={() => navigate(-1)}
                    >
                      Back
                    </button>
                    <button
                      type="button"
                      className="detail-btn detail-btn--save"
                      onClick={() => void handleCreateMissingWork()}
                      disabled={isCreatingMissingWork}
                    >
                      {isCreatingMissingWork ? "Creating..." : "Create work"}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="detail-form-actions">
                  <button
                    type="button"
                    className="detail-btn detail-btn--cancel"
                    onClick={() => navigate(-1)}
                  >
                    Back
                  </button>
                </div>
              )}
            </section>
          </div>
        </div>
      </div>
    );
  }

  const sourceCount = finderFiles.length + (dropboxUrl ? 1 : 0);
  const visibleAuthors = work.authors || [];
  const firstAuthor = visibleAuthors[0];
  const extraAuthors = visibleAuthors.slice(1);
  const extraAuthorCount = Math.max(0, visibleAuthors.length - 1);
  const visibleTags = work.tags || [];
  const firstTag = visibleTags[0];
  const extraTags = visibleTags.slice(1);
  const extraTagCount = Math.max(0, visibleTags.length - 1);
  const fileControls = (sourceCount > 1 || dropboxUrl) && (
    <section className="detail-action-files" aria-label="PDF sources">
      {sourceCount > 1 && <h2>Files</h2>}
      <div className="detail-action-files__sources">
        {finderFiles.length > 1 ? (
          <FinderButton
            onClick={toggleFinderFiles}
            aria-label="Finder"
            title="Choose a local PDF"
            aria-expanded={isFinderDropdownOpen}
            aria-controls="detail-local-pdf-files"
          />
        ) : finderFiles.length === 1 && dropboxUrl ? (
          <button
            type="button"
            aria-pressed={selectedPdfUrl === finderFiles[0].url}
            onClick={() => selectPdf(finderFiles[0].url)}
          >
            <AppIcon name="pdf" size={16} /> Local PDF
          </button>
        ) : null}
        {dropboxUrl && (
          <button
            type="button"
            aria-pressed={selectedPdfUrl === dropboxUrl}
            onClick={() => selectPdf(dropboxUrl)}
          >
            <AppIcon name="dropbox" size={18} /> Dropbox
          </button>
        )}
      </div>
      {finderFiles.length > 1 && isFinderDropdownOpen && (
        <ul id="detail-local-pdf-files" className="detail-action-files__list">
          {finderFiles.map(({ label, url }) => (
            <li key={label}>
              <button type="button" aria-current={selectedPdfUrl === url || undefined} onClick={() => selectPdf(url)}>
                <span>{label}</span>
                {selectedPdfUrl === url && <AppIcon name="check" size={16} />}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );

  return (
    <div
      className="detail-page detail-page--reader"
      style={
        {
          "--detail-min-conversation-width": MIN_CONVERSATION_WIDTH + "px",
          "--detail-page-border-image": work.background_img_url
            ? `url("${work.background_img_url}")`
            : "none",
        } as React.CSSProperties
      }
    >
      <div className="detail-split-view-container detail-split-view-container--reading">
        <span className="detail-conversation-measure" ref={conversationMeasureRef} aria-hidden="true" />
        <div className={`detail-main-content-pane${isMainVisible ? "" : " detail-main-content-pane--viewer-only"}`}>
          <header className="detail-book-info" hidden={!isMainVisible}>
            <h1 className="detail-title">
              {isAdmin ? (
                <button
                  type="button"
                  className="detail-title-button"
                  onClick={openTitleModal}
                >
                  <span className="detail-title-button__text">
                    {work.title || "Untitled Work"}
                  </span>
                  <span
                    className="detail-title-button__icon"
                    aria-hidden="true"
                  >
                    <AppIcon name="edit" title="Edit title" size={18} />
                  </span>
                </button>
              ) : (
                work.title || "Untitled Work"
              )}
            </h1>
            <div className="detail-metadata">
              {firstAuthor && (
                <MetadataPillWrap
                  className="detail-author-pill-wrap"
                  ref={authorDropdownRef}
                >
                  <MetadataPill className="detail-author-pill">
                    <>
                      {isAdmin && (
                        <MetadataPillSegment
                          as="button"
                          type="button"
                          className="detail-author-pill__icon-button"
                          onClick={openAuthorsModal}
                          aria-label="Edit authors"
                        >
                          <AppIcon name="edit" title="Edit authors" size={13} />
                        </MetadataPillSegment>
                      )}
                      <MetadataPillSegment
                        as={Link}
                        divided={isAdmin}
                        to={`/collection/${encodeURIComponent(firstAuthor)}`}
                        className="detail-author-pill__link"
                      >
                        {firstAuthor}
                      </MetadataPillSegment>
                      {extraAuthorCount > 0 && (
                        <MetadataPillSegment
                          as="button"
                          type="button"
                          divided
                          className="detail-author-pill__more-button"
                          onClick={() =>
                            setIsAuthorDropdownOpen((current) => !current)
                          }
                          aria-label={`Show ${extraAuthorCount} more authors`}
                          aria-expanded={isAuthorDropdownOpen}
                        >
                          {extraAuthorCount}+
                        </MetadataPillSegment>
                      )}
                    </>
                  </MetadataPill>
                  {extraAuthorCount > 0 && isAuthorDropdownOpen && (
                    <MetadataDropdown className="detail-author-dropdown">
                      {extraAuthors.map((author) => (
                        <MetadataDropdownItem
                          as={Link}
                          key={author}
                          to={`/collection/${encodeURIComponent(author)}`}
                          className="detail-author-dropdown__item"
                          onClick={() => setIsAuthorDropdownOpen(false)}
                        >
                          {author}
                        </MetadataDropdownItem>
                      ))}
                    </MetadataDropdown>
                  )}
                </MetadataPillWrap>
              )}

              {firstTag ? (
                <MetadataPillWrap
                  className="detail-tag-pill-wrap"
                  ref={tagDropdownRef}
                >
                  <MetadataPill className="detail-tag-pill">
                    <>
                      {isAdmin && (
                        <MetadataPillSegment
                          as="button"
                          type="button"
                          className="detail-tag-pill__icon-button"
                          onClick={openTagsModal}
                          aria-label="Edit tags"
                        >
                          <AppIcon name="edit" title="Edit tags" size={13} />
                        </MetadataPillSegment>
                      )}
                      <MetadataPillSegment
                        as="button"
                        type="button"
                        divided={isAdmin}
                        className="detail-tag-pill__link detail-tag-pill__link-button"
                        onClick={() =>
                          openSearchDrawer(formatTagLabel(firstTag))
                        }
                      >
                        {formatTagLabel(firstTag)}
                      </MetadataPillSegment>
                      {extraTagCount > 0 && (
                        <MetadataPillSegment
                          as="button"
                          type="button"
                          divided
                          className="detail-tag-pill__more-button"
                          onClick={() =>
                            setIsTagDropdownOpen((current) => !current)
                          }
                          aria-label={`Show ${extraTagCount} more tags`}
                          aria-expanded={isTagDropdownOpen}
                        >
                          {extraTagCount}+
                        </MetadataPillSegment>
                      )}
                    </>
                  </MetadataPill>
                  {extraTagCount > 0 && isTagDropdownOpen && (
                    <MetadataDropdown className="detail-tag-dropdown">
                      {extraTags.map((tag) => (
                        <MetadataDropdownItem
                          as="button"
                          type="button"
                          key={tag}
                          className="detail-tag-dropdown__item"
                          onClick={() => {
                            setIsTagDropdownOpen(false);
                            openSearchDrawer(formatTagLabel(tag));
                          }}
                        >
                          {formatTagLabel(tag)}
                        </MetadataDropdownItem>
                      ))}
                    </MetadataDropdown>
                  )}
                </MetadataPillWrap>
              ) : (
                isAdmin && (
                  <MetadataPill
                    className="detail-tag-pill detail-tag-pill--empty"
                    onClick={openTagsModal}
                  >
                    <MetadataPillSegment className="detail-tag-pill__empty-content">
                      <AppIcon
                        name="close"
                        title="Add tag"
                        size={12}
                        style={{ transform: "rotate(45deg)" }}
                      />
                      <span>Add tag</span>
                    </MetadataPillSegment>
                  </MetadataPill>
                )
              )}
            </div>
          </header>
          <ReaderSlidePanel
            kind="conversation"
            mode={isMainVisible ? "inline" : isConversationBookmarkOpen ? "open" : "closed"}
            onToggle={toggleConversationBookmark}
            onClose={() => setConversationPlacement("collapsed")}
            panelRef={conversationPanelRef}
          >
            <QuoteConversationWorkspace
              key={`detail-quote-workspace-${work.id}-${initialConversationQuoteId || "none"}-${conversationDraftIntent?.token || 0}`}
              workId={work.id}
              quotes={displayQuotes}
              initialQuoteId={initialConversationQuoteId}
              incomingDraft={conversationDraftIntent}
              onRefresh={fetchData}
              onCollapse={collapseConversations}
              onDock={isConversationBookmarkOpen && !narrowReader ? dockConversations : undefined}
              onRevealConversation={revealConversations}
            />
          </ReaderSlidePanel>
        </div>
        <div className="detail-pdf-viewer-pane">
          {viewerInitialUrl ? (
            <div className="detail-pdf-frame-wrapper" ref={pdfFrameWrapperRef}>
              <iframe
                title="PDF viewer"
                src={viewerInitialUrl}
                width="100%"
                height="100%"
                className="detail-pdf-iframe"
              />
              {isReadingFocusVisible && (
                <div
                  className="detail-reading-focus-overlay"
                  aria-hidden="true"
                >
                  <div
                    className="detail-reading-focus-overlay__toolbar"
                    style={{ height: effectiveToolbarHeight }}
                  />
                  <div
                    className="detail-reading-focus-overlay__mask detail-reading-focus-overlay__mask--top"
                    style={{
                      top: effectiveToolbarHeight,
                      height: Math.max(
                        0,
                        effectiveFocusTop - effectiveToolbarHeight,
                      ),
                      backgroundColor: readingFocusOverlayColor,
                    }}
                  />
                  <div
                    className="detail-reading-focus-overlay__window"
                    style={{
                      top: effectiveFocusTop,
                      height: effectiveFocusHeight,
                    }}
                  >
                    <div className="detail-reading-focus-overlay__action-zone">
                      <button
                        type="button"
                        className="detail-reading-focus-overlay__action"
                        onClick={() => {
                          void triggerClipboardQuoteCapture("analyze");
                        }}
                      >
                        <AppIcon name="analyze" size={14} />
                      </button>
                      <button
                        type="button"
                        className="detail-reading-focus-overlay__action"
                        onClick={() => {
                          void triggerClipboardQuoteCapture("translate");
                        }}
                      >
                        <AppIcon name="translate" size={14} />
                      </button>
                    </div>
                  </div>
                  <div
                    className="detail-reading-focus-overlay__mask detail-reading-focus-overlay__mask--bottom"
                    style={{
                      bottom: 0,
                      height: effectiveFocusBottom,
                      backgroundColor: readingFocusOverlayColor,
                    }}
                  />
                </div>
              )}
            </div>
          ) : (
            <div className="detail-pdf-placeholder">
              <p>No PDF available.</p>
              {isAdmin && <button type="button" onClick={openUploadModal}>Upload PDF</button>}
            </div>
          )}
        </div>
      </div>

      <DetailActionPanel
        workId={work.id}
        coverImageUrl={work.cover_img_url}
        isAdmin={isAdmin}
        onCoverUploadSuccess={fetchData}
        read={read}
        liked={liked}
        shelved={shelved}
        displayRating={displayRating}
        isOpen={isActionDrawerOpen}
        onToggle={toggleActionDrawer}
        progressContent={work.page_count > 0 ? (
          <ProgressBar
            work={work}
            isSaving={isSavingProgress}
            onSavePage={saveProgressPage}
          />
        ) : null}
        fileControls={fileControls}
        onToggleAction={toggleAction}
        onResetHoverRating={() => setHoverRating(0)}
        onStarMouseMove={handleStarMouseMove}
        onStarClick={handleStarClick}
      />

      <DetailDropboxLinkModal
        isOpen={isDropboxLinkModalOpen}
        value={dropboxLinkDraft}
        error={dropboxLinkError}
        isSaving={isDropboxSaving}
        onClose={closeDropboxLinkModal}
        onChange={handleDropboxLinkChange}
        onSubmit={handleDropboxLinkSubmit}
      />
      <DetailFileUploadModal
        key={uploadModalVersion}
        isOpen={isUploadModalOpen}
        isUploading={isUploadingFile}
        error={uploadError}
        onUpload={handleWorkFileUpload}
        onClose={closeUploadModal}
      />

      {hasPdf && (
        <ReaderSlidePanel
          kind="reading-focus"
          mode={isReadingFocusOpen ? "open" : "closed"}
          onToggle={isReadingFocusOpen ? closeReadingFocusPanel : openReadingFocusPanel}
        >
          <div className="reader-panel-surface detail-reading-focus-panel">
            <h2>Reading Focus</h2>
            <div className="detail-reading-focus-form">
              <label className="detail-reading-focus-toggle">
                <span className="detail-reading-focus-toggle__text">
                  <span className="detail-reading-focus-toggle__title">
                    Reading focus
                  </span>
                  <span className="detail-reading-focus-toggle__description">
                    Dim the page around a centered reading window.
                  </span>
                </span>
                <input
                  type="checkbox"
                  checked={readingFocusDraft.enabled}
                  onChange={(event) =>
                    setReadingFocusDraft((current) => ({
                      ...current,
                      enabled: event.target.checked,
                    }))
                  }
                  className="detail-reading-focus-toggle__input"
                />
              </label>
              <div className="detail-reading-focus-layout">
                <div className="detail-reading-focus-preview-panel">
                  <div
                    ref={readingFocusPreviewRef}
                    className={[
                      "detail-reading-focus-preview",
                      !readingFocusDraft.enabled
                        ? "detail-reading-focus-preview--disabled"
                        : "",
                    ]
                      .filter(Boolean)
                      .join(" ")}
                  >
                    {previewToolbarHeight > 0 ? (
                      <div
                        className="detail-reading-focus-preview__toolbar"
                        style={{ height: previewToolbarHeight }}
                      />
                    ) : null}
                    <div className="detail-reading-focus-preview__page">
                      {READING_FOCUS_PREVIEW_TEXT.map((paragraph) => (
                        <p
                          key={paragraph}
                          className="detail-reading-focus-preview__text"
                        >
                          {paragraph}
                        </p>
                      ))}
                    </div>
                    <div className="detail-reading-focus-overlay detail-reading-focus-overlay--preview">
                      <div
                        className="detail-reading-focus-overlay__mask detail-reading-focus-overlay__mask--top"
                        style={{
                          top: previewToolbarHeight,
                          height: Math.max(
                            0,
                            previewFocusTop - previewToolbarHeight,
                          ),
                          backgroundColor: previewReadingFocusOverlayColor,
                        }}
                      />
                      <div
                        className="detail-reading-focus-overlay__window detail-reading-focus-overlay__window--interactive"
                        style={{
                          top: previewFocusTop,
                          height: previewFocusHeight,
                          borderColor: previewReadingFocusOverlayColor,
                        }}
                        onPointerDown={(event) =>
                          startReadingFocusPreviewDrag(event, "move")
                        }
                      >
                        <button
                          type="button"
                          className="detail-reading-focus-overlay__handle detail-reading-focus-overlay__handle--top"
                          aria-label="Adjust reading focus top edge"
                          onPointerDown={(event) => {
                            event.stopPropagation();
                            startReadingFocusPreviewDrag(event, "resize-top");
                          }}
                          disabled={!readingFocusDraft.enabled}
                        />
                        <button
                          type="button"
                          className="detail-reading-focus-overlay__handle detail-reading-focus-overlay__handle--bottom"
                          aria-label="Adjust reading focus bottom edge"
                          onPointerDown={(event) => {
                            event.stopPropagation();
                            startReadingFocusPreviewDrag(event, "resize-bottom");
                          }}
                          disabled={!readingFocusDraft.enabled}
                        />
                      </div>
                      <div
                        className="detail-reading-focus-overlay__mask detail-reading-focus-overlay__mask--bottom"
                        style={{
                          bottom: 0,
                          height: previewFocusBottom,
                          backgroundColor: previewReadingFocusOverlayColor,
                        }}
                      />
                    </div>
                  </div>
                </div>

                <div className="detail-reading-focus-controls">
                  <div className="detail-reading-focus-controls__header">Mask</div>
                  <label className="detail-reading-focus-field">
                    <span className="detail-reading-focus-field__row">
                      <span className="detail-reading-focus-field__label">
                        Color
                      </span>
                      <span className="detail-reading-focus-field__value">
                        {readingFocusDraft.maskColor.toUpperCase()}
                      </span>
                    </span>
                    <span className="detail-reading-focus-color-row">
                      <input
                        type="color"
                        value={readingFocusDraft.maskColor}
                        onChange={(event) =>
                          setReadingFocusDraft((current) => ({
                            ...current,
                            maskColor: event.target.value,
                          }))
                        }
                        className="detail-reading-focus-color-input"
                        disabled={!readingFocusDraft.enabled}
                      />
                    </span>
                  </label>

                  <label className="detail-reading-focus-field">
                    <span className="detail-reading-focus-field__row">
                      <span className="detail-reading-focus-field__label">
                        Opacity
                      </span>
                      <span className="detail-reading-focus-field__value">
                        {Math.round(readingFocusDraft.maskOpacity * 100)}%
                      </span>
                    </span>
                    <input
                      type="range"
                      min="0"
                      max="100"
                      step="1"
                      value={Math.round(readingFocusDraft.maskOpacity * 100)}
                      onChange={(event) =>
                        setReadingFocusDraft((current) => ({
                          ...current,
                          maskOpacity: Number(event.target.value) / 100,
                        }))
                      }
                      className="detail-reading-focus-range"
                      disabled={!readingFocusDraft.enabled}
                    />
                  </label>

                  <p className="detail-reading-focus-instruction">
                    Drag the clear window to move it. Drag the top or bottom edge to
                    resize the reading band.
                  </p>
                </div>
              </div>
            </div>

            <div className="detail-reading-focus-actions">
              <button
                type="button"
                onClick={closeReadingFocusPanel}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveReadingFocus}
                className="detail-reading-focus-actions__save"
              >
                Save
              </button>
            </div>
          </div>
        </ReaderSlidePanel>
      )}

      <Modal
        isOpen={isAdmin && isAuthorsModalOpen}
        onClose={closeAuthorsModal}
        cardClassName="modal-card--wide detail-authors-modal"
      >
        <div className="modal-header">
          <AppIcon name="users" title="Authors" size={16} />
          <p className="modal-subtitle">Authors</p>
        </div>

        <div className="detail-tag-editor">
          {authorDrafts.map((author) => (
            <div
              key={author.id}
              className={`detail-tag-editor__pill ${editingAuthorId === author.id ? "detail-tag-editor__pill--editing" : ""}`}
              onClick={() => setEditingAuthorId(author.id)}
              role="button"
              tabIndex={0}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  setEditingAuthorId(author.id);
                }
              }}
            >
              {editingAuthorId === author.id ? (
                <input
                  value={author.value}
                  onChange={(event) =>
                    updateAuthorDraftValue(author.id, event.target.value)
                  }
                  onClick={(event) => event.stopPropagation()}
                  onBlur={() => setEditingAuthorId(null)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      setEditingAuthorId(null);
                    }
                  }}
                  className="detail-tag-editor__input"
                  autoFocus
                />
              ) : (
                <span className="detail-tag-editor__label">
                  {author.value || "Untitled author"}
                </span>
              )}
              <button
                type="button"
                className="detail-tag-editor__remove"
                onClick={(event) => {
                  event.stopPropagation();
                  removeAuthorDraft(author.id);
                }}
                aria-label={`Delete ${author.value || "author"}`}
              >
                <AppIcon name="close" title="Delete author" size={12} />
              </button>
            </div>
          ))}
          <button
            type="button"
            className="detail-tag-editor__pill detail-tag-editor__pill--add"
            onClick={addAuthorDraft}
          >
            <AppIcon
              name="close"
              title="Add author"
              size={12}
              style={{ transform: "rotate(45deg)" }}
            />
          </button>
        </div>

        <div className="modal-actions">
          <button
            type="button"
            onClick={closeAuthorsModal}
            className="modal-btn modal-btn--cancel"
            disabled={isSavingAuthors}
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => {
              void handleSaveAuthors();
            }}
            className="modal-btn modal-btn--save"
            disabled={isSavingAuthors}
          >
            {isSavingAuthors ? "Saving..." : "Save"}
          </button>
        </div>
      </Modal>

      <Modal
        isOpen={isAdmin && isTagsModalOpen}
        onClose={closeTagsModal}
        cardClassName="modal-card--wide detail-tags-modal"
      >
        <div className="modal-header">
          <AppIcon name="tag" title="Tags" size={16} />
          <p className="modal-subtitle">Tags</p>
        </div>

        <div className="detail-tag-editor">
          {tagDrafts.map((tag) => (
            <div
              key={tag.id}
              className={`detail-tag-editor__pill ${editingTagId === tag.id ? "detail-tag-editor__pill--editing" : ""}`}
              onClick={() => setEditingTagId(tag.id)}
              role="button"
              tabIndex={0}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  setEditingTagId(tag.id);
                }
              }}
            >
              {editingTagId === tag.id ? (
                <input
                  value={tag.value}
                  onChange={(event) =>
                    updateTagDraftValue(tag.id, event.target.value)
                  }
                  onClick={(event) => event.stopPropagation()}
                  onBlur={() => setEditingTagId(null)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      setEditingTagId(null);
                    }
                  }}
                  className="detail-tag-editor__input"
                  autoFocus
                />
              ) : (
                <span className="detail-tag-editor__label">
                  {tag.value || "Untitled tag"}
                </span>
              )}
              <button
                type="button"
                className="detail-tag-editor__remove"
                onClick={(event) => {
                  event.stopPropagation();
                  removeTagDraft(tag.id);
                }}
                aria-label={`Delete ${tag.value || "tag"}`}
              >
                <AppIcon name="close" title="Delete tag" size={12} />
              </button>
            </div>
          ))}
          <button
            type="button"
            className="detail-tag-editor__pill detail-tag-editor__pill--add"
            onClick={addTagDraft}
          >
            <AppIcon
              name="close"
              title="Add tag"
              size={12}
              style={{ transform: "rotate(45deg)" }}
            />
          </button>
        </div>

        <div className="modal-actions">
          <button
            type="button"
            onClick={closeTagsModal}
            className="modal-btn modal-btn--cancel"
            disabled={isSavingTags}
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => {
              void handleSaveTags();
            }}
            className="modal-btn modal-btn--save"
            disabled={isSavingTags}
          >
            {isSavingTags ? "Saving..." : "Save"}
          </button>
        </div>
      </Modal>

      <Modal
        isOpen={isAdmin && isTitleModalOpen}
        onClose={closeTitleModal}
        cardClassName="detail-title-modal"
      >
        <div className="modal-header">
          <AppIcon name="edit" title="Title" size={16} />
          <p className="modal-subtitle">
            Update the title or correct the canonical work ID.
          </p>
        </div>

        <div className="detail-title-modal__fields">
          <label className="detail-title-modal__field">
            <span className="detail-title-modal__label">Work ID</span>
            <input
              type="text"
              value={workIdDraft}
              onChange={(event) => setWorkIdDraft(event.target.value)}
              className="modal-input detail-title-modal__input detail-title-modal__input--id"
              placeholder="Enter work ID"
              autoFocus
              spellCheck={false}
              autoCapitalize="none"
              autoCorrect="off"
            />
          </label>

          <label className="detail-title-modal__field">
            <span className="detail-title-modal__label">Title</span>
            <input
              type="text"
              value={titleDraft}
              onChange={(event) => setTitleDraft(event.target.value)}
              className="modal-input detail-title-modal__input"
              placeholder="Enter title"
            />
          </label>
        </div>

        <div className="detail-title-modal__related-actions">
          <button type="button" className="modal-btn modal-btn--cancel" disabled={isSavingTitle} onClick={() => {
            closeTitleModal();
            openPageCountModal();
          }}>
            Page count…
          </button>
          <button type="button" className="modal-btn modal-btn--cancel" disabled={isSavingTitle} onClick={() => {
            closeTitleModal();
            openDropboxLinkModal();
          }}>
            Dropbox link…
          </button>
        </div>

        <div className="modal-actions">
          <button
            type="button"
            onClick={closeTitleModal}
            className="modal-btn modal-btn--cancel"
            disabled={isSavingTitle}
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => {
              void handleSaveTitle();
            }}
            className="modal-btn modal-btn--primary"
            disabled={isSavingTitle}
          >
            {isSavingTitle ? "Saving..." : "Save"}
          </button>
        </div>
      </Modal>

      <Modal
        isOpen={isAdmin && isPageCountModalOpen}
        onClose={closePageCountModal}
        cardClassName="detail-page-count-modal"
      >
        <div className="modal-header">
          <AppIcon name="edit" title="Page count" size={16} />
          <p className="modal-subtitle">Page count</p>
        </div>

        <label className="detial-page-modal__field">
          <div className="detail-page-count-stepper">
            <button
              type="button"
              className="detail-page-count-stepper__button"
              onClick={() => handleAdjustPageCount(-1)}
              aria-label="Decrease page count"
            >
              <span
                className="detail-page-count-stepper__symbol"
                aria-hidden="true"
              >
                -
              </span>
            </button>
            <input
              type="number"
              min="0"
              step="1"
              inputMode="numeric"
              value={pageCountDraft}
              onChange={(event) => setPageCountDraft(event.target.value)}
              className="modal-input detail-page-count-stepper__input"
              placeholder="Enter page count"
              autoFocus
            />
            <button
              type="button"
              className="detail-page-count-stepper__button"
              onClick={() => handleAdjustPageCount(1)}
              aria-label="Increase page count"
            >
              <AppIcon
                name="close"
                size={12}
                title="Increase page count"
                style={{ transform: "rotate(45deg)" }}
              />
            </button>
          </div>
        </label>

        <div className="modal-actions">
          <button
            type="button"
            onClick={closePageCountModal}
            className="modal-btn modal-btn--cancel"
            disabled={isSavingPageCount}
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSavePageCount}
            className="modal-btn modal-btn--primary"
            disabled={isSavingPageCount}
          >
            {isSavingPageCount ? "Saving..." : "Save"}
          </button>
        </div>
      </Modal>
    </div>
  );
}
