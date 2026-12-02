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
const MobileHome = lazy(async () => ({
  default: (await import("./components/SplashPage")).SplashPage,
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
    if (isMobilePlatform()) {
      return (
        <BrowserRouter>
          <ToastViewport />
          <Suspense fallback={routeFallback}>
            <Routes>
              <Route path="/" element={<MobileHome mobile />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </Suspense>
        </BrowserRouter>
      );
    }

    return (
      <AuthProvider>
        <BrowserRouter>
          <WorkDetailScrollReset />
          <ToastViewport />
          <Suspense fallback={routeFallback}>
            <Routes>
              <Route path="/login" element={<Navigate to="/" state={{ openInbox: true }} replace />} />
              <Route element={<ReaderLayout />}>
                <Route path="/" element={<HomePage />} />
                <Route path="/search" element={<SearchPage />} />
                <Route path="/work/:id" element={<DetailPageWrapper />} />
                <Route element={<ProtectedRoute />}>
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
