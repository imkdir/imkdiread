import { useAuth } from "../components/AuthContext";
import { useEffect } from "react";
import { emptyWallpapers, subscribeWallpaperUpload, wallpapersQuery } from "../services/wallpapers";
import { useSharedQuery } from "./useSharedQuery";

export function usePersonalWallpapers(accountId?: string, onUpload?: () => void) {
  const { scope } = useAuth();
  const owner = accountId && scope.accountId === accountId ? wallpapersQuery(scope) : undefined;
  const { data } = useSharedQuery(owner, true, false);
  useEffect(() => {
    if (!owner || !onUpload) return;
    return subscribeWallpaperUpload(scope, onUpload);
  }, [owner, onUpload, scope]);
  return data ?? emptyWallpapers;
}
