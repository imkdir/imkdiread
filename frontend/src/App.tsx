import React, { Suspense, lazy } from "react";
import { BrowserRouter, Navigate, Routes, Route } from "react-router-dom";

import { NotFound } from "./components/NotFound";
import { ToastViewport } from "./components/ToastViewport";
import { AuthProvider } from "./components/AuthContext";
import { ProtectedRoute } from "./components/ProtectedRoute";
import { WorkDetailScrollReset } from "./components/WorkDetailScrollReset";

const SearchPage = lazy(async () => ({
  default: (await import("./pages/SearchPage")).SearchPage,
}));
const PublicProfilePageWrapper = lazy(async () => ({
  default: (await import("./pages/PublicProfilePage")).PublicProfilePageWrapper,
}));
const DetailPageWrapper = lazy(async () => ({
  default: (await import("./pages/DetailPage")).DetailPageWrapper,
}));
const QuoteConversationPageWrapper = lazy(async () => ({
  default: (await import("./pages/QuoteConversationPage"))
    .QuoteConversationPageWrapper,
}));
const HomePage = lazy(async () => ({
  default: (await import("./pages/HomePage")).HomePage,
}));
const PersonalLibraryPage = lazy(async () => ({
  default: (await import("./pages/PersonalLibraryPage")).PersonalLibraryPage,
}));
const PersonalBookPage = lazy(async () => ({
  default: (await import("./pages/PersonalLibraryPage")).PersonalBookPage,
}));
const DropboxCallback = lazy(async () => ({
  default: (await import("./pages/DropboxCallback")).DropboxCallback,
}));
const PhotoAlbumPage = lazy(async () => ({
  default: (await import("./pages/PersonalLibraryPage")).PhotoAlbumPage,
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

export default class App extends React.Component<Record<string, never>> {
  render() {
    const mobile = isMobilePlatform();

    return (
      <AuthProvider>
        <BrowserRouter>
          <WorkDetailScrollReset />
          <ToastViewport />
          <Suspense fallback={routeFallback}>
            <Routes>
              <Route path="/login" element={<Navigate to="/" state={{ openInbox: true }} replace />} />
              <Route element={<ReaderLayout mobile={mobile} />}>
                <Route path="/" element={<HomePage mobile={mobile} />} />
                <Route path="/search" element={<SearchPage />} />
                <Route path="/work/:id" element={<DetailPageWrapper />} />
                <Route element={<ProtectedRoute />}>
                  <Route path="/library" element={<PersonalLibraryPage />} />
                  <Route path="/library/dropbox" element={<DropboxCallback />} />
                  <Route path="/library/:sourceId" element={<PersonalBookPage />} />
                  <Route path="/photos" element={<PhotoAlbumPage />} />
                  <Route path="/users/:username" element={<PublicProfilePageWrapper />} />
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
