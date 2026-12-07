// Read-only compatibility for history entries created before wallpaper
// selection was moved into the persistent reader layout.
export type WallpaperHomeState = {
  wallpaperKey: string;
  wallpaperAccountId: string;
  wallpaperResume?: string;
};

export function isReaderResumePath(value: unknown): value is string {
  return typeof value === "string" && /^\/(?:work\/[^/?#]+(?:\/conversation\/\d+)?|quote\/\d+)(?:\?[^#]*)?$/.test(value);
}
