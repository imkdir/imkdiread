import React, { Suspense, lazy } from "react";
import { BrowserRouter, Navigate, Routes, Route, useParams } from "react-router-dom";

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
const HomePage = lazy(async () => ({
  default: (await import("./pages/HomePage")).HomePage,
}));
const ReleaseNotesPage = lazy(async () => ({
  default: (await import("./pages/ReleaseNotesPage")).ReleaseNotesPage,
}));
const DropboxCallback = lazy(async () => ({
  default: (await import("./pages/DropboxCallback")).DropboxCallback,
}));
const ReaderLayout = lazy(async () => ({
  default: (await import("./components/ReaderLayout")).ReaderLayout,
}));
const styles: { [key: string]: React.CSSProperties } = {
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

export default class App extends React.Component<Record<string, never>> {
  render() {
    const mobile = isMobilePlatform();

    return (
      <AuthProvider>
        <BrowserRouter>
          <WorkDetailScrollReset />
          <Suspense fallback={routeFallback}>
            <Routes>
              <Route path="/release-notes" element={<ReleaseNotesPage />} />
              <Route path="/login" element={<Navigate to="/" state={{ openInbox: true }} replace />} />
              <Route path="/q/:token" element={<ShortSharePage kind="q" />} />
              <Route path="/w/:token" element={<ShortSharePage kind="w" />} />
              <Route element={<ReaderLayout mobile={mobile} />}>
                <Route path="/" element={<HomePage mobile={mobile} />} />
                <Route path="/search" element={<SearchPage />} />
                <Route path="/work/:id" element={<DetailPageWrapper />} />
                <Route path="/work-share/:id/:token" element={<WorkShareRedirect />} />
                <Route element={<ProtectedRoute />}>
                  <Route path="/auth/dropbox" element={<DropboxCallback />} />
                  <Route path="/quote/:quoteId" element={<QuoteReaderPage />} />
                  <Route path="/quotes/:quoteId" element={<QuotesRedirect />} />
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
}
