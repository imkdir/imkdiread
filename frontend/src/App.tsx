import { Suspense, lazy, type CSSProperties } from "react";
import { BrowserRouter, Navigate, Routes, Route, useLocation, useParams } from "react-router-dom";

import { NotFound } from "./components/NotFound";
import { AuthProvider } from "./components/AuthContext";
import { ProtectedRoute } from "./components/ProtectedRoute";
import { WorkDetailScrollReset } from "./components/WorkDetailScrollReset";

const SearchPage = lazy(async () => ({
  default: (await import("./pages/SearchPage")).SearchPage,
}));
const DetailPageWrapper = lazy(async () => ({
  default: (await import("./pages/DetailPage")).DetailPageWrapper,
}));
const QuoteConversationPageWrapper = lazy(async () => ({
  default: (await import("./pages/QuoteConversationPage"))
    .QuoteConversationPageWrapper,
}));
const QuoteReaderPage = lazy(async () => ({
  default: (await import("./pages/QuoteReaderPage")).QuoteReaderPage,
}));
const QuotesRedirect = lazy(async () => ({
  default: (await import("./pages/QuoteReaderPage")).QuotesRedirect,
}));
const ShortSharePage = lazy(async () => ({
  default: (await import("./pages/ShortSharePage")).ShortSharePage,
}));
const SharedQuotePage = lazy(async () => ({
  default: (await import("./pages/SharedQuotePage")).SharedQuotePage,
}));
const HomePage = lazy(async () => ({
  default: (await import("./pages/HomePage")).HomePage,
}));
const DropboxCallback = lazy(async () => ({
  default: (await import("./pages/DropboxCallback")).DropboxCallback,
}));
const ReaderLayout = lazy(async () => ({
  default: (await import("./components/ReaderLayout")).ReaderLayout,
}));
const styles: { [key: string]: CSSProperties } = {
  routeFallback: {
    minHeight: "100vh",
    width: "100%",
    background: "var(--page-background)",
  },
};

const routeFallback = <div style={styles.routeFallback} />;

function isMobilePlatform() {
  const { userAgent, platform, maxTouchPoints } = window.navigator;
  return /Android|iPhone|iPad|iPod|Mobile|Windows Phone/i.test(userAgent) ||
    (platform === "MacIntel" && maxTouchPoints > 1);
}

function WorkShareRedirect() {
  const { id } = useParams();
  return <Navigate to={id ? `/work/${encodeURIComponent(id)}` : "/"} replace />;
}

function QuoteLinkLayout({ mobile }: { mobile: boolean }) {
  const { search } = useLocation();
  if (new URLSearchParams(search).has("share")) return <SharedQuotePage kind="long" />;
  return <ReaderLayout mobile={mobile} />;
}

export default function App() {
  const mobile = isMobilePlatform();

  return (
    <AuthProvider>
      <BrowserRouter>
        <WorkDetailScrollReset />
        <Suspense fallback={routeFallback}>
          <Routes>
            <Route path="/release-notes" element={<Navigate to="/" state={{ openReleaseNotes: true }} replace />} />
            <Route path="/login" element={<Navigate to="/" state={{ openInbox: true }} replace />} />
            <Route path="/q/:token" element={<SharedQuotePage kind="short" />} />
            <Route path="/w/:token" element={<ShortSharePage />} />
            <Route path="/quote/:quoteId" element={<QuoteLinkLayout mobile={mobile} />}>
              <Route element={<ProtectedRoute />}>
                <Route index element={<QuoteReaderPage />} />
              </Route>
            </Route>
            <Route path="/quotes/:quoteId" element={<QuoteLinkLayout mobile={mobile} />}>
              <Route element={<ProtectedRoute />}>
                <Route index element={<QuotesRedirect />} />
              </Route>
            </Route>
            <Route element={<ReaderLayout mobile={mobile} />}>
              <Route path="/" element={<HomePage mobile={mobile} />} />
              <Route path="/search" element={<SearchPage />} />
              <Route path="/work/:id" element={<DetailPageWrapper />} />
              <Route path="/work-share/:id/:token" element={<WorkShareRedirect />} />
              <Route element={<ProtectedRoute />}>
                <Route path="/auth/dropbox" element={<DropboxCallback />} />
                <Route
                  path="/work/:id/conversation/:quoteId"
                  element={<QuoteConversationPageWrapper />}
                />
              </Route>
            </Route>
            <Route path="*" element={<NotFound />} />
          </Routes>
        </Suspense>
      </BrowserRouter>
    </AuthProvider>
  );
}
