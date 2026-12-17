import { readerPreferencePatch, type ReaderPreferencePatch } from "../../../shared/readerPreferences.mjs";

const guestKey = "plato.reader-preferences.guest.v1";
export const accountLibraryPreferenceKey = (accountId: string) => `plato.personal-library.${accountId}`;
const pendingKey = (accountId: string) => `plato.reader-preferences.pending.v1.${accountId}`;

function read(key: string): ReaderPreferencePatch {
  try { return readerPreferencePatch(JSON.parse(localStorage.getItem(key) ?? "{}")); }
  catch { return {}; }
}

function write(key: string, prefs: ReaderPreferencePatch) {
  try {
    if (Object.keys(prefs).length) localStorage.setItem(key, JSON.stringify(prefs));
    else localStorage.removeItem(key);
  } catch { /* Preferences remain usable in this session. */ }
}

export function rememberCreatedAccountReaderPreferences(accountId: string, prefs: ReaderPreferencePatch) {
  if (Object.keys(prefs).length) write(accountLibraryPreferenceKey(accountId), readerPreferencePatch(prefs));
}

function get(key: string) {
  try { return localStorage.getItem(key); } catch { return null; }
}

function parse(key: string): unknown {
  try { return JSON.parse(get(key) ?? "null"); } catch { return null; }
}

export function legacyReaderPreferences(accountId?: string): ReaderPreferencePatch {
  const owner = accountId ?? "guest";
  const focus = parse(`detail-reading-focus-settings.${owner}`) as { enabled?: unknown; focusTopRatio?: unknown; focusHeightRatio?: unknown } | null;
  const panes = parse(`plato.pane-order.reader-workspace.${owner}`);
  const companion = accountId ? "conversation" : "quotes";
  const order = Array.isArray(panes) && panes.length === 2
    ? panes[0] === "reader" && panes[1] === companion ? true
      : panes[0] === companion && panes[1] === "reader" ? false : undefined
    : undefined;
  return readerPreferencePatch({
    catalogueView: get("plato.catalogue-view.v1"),
    defaultConversationModel: get(`plato.conversation-model.${owner}`),
    readerWallpaperKey: accountId ? get(`plato.reader-wallpaper.${accountId}`) : undefined,
    readerCompanionOnRight: order,
    focusEnabled: focus?.enabled, focusTopRatio: focus?.focusTopRatio, focusHeightRatio: focus?.focusHeightRatio,
    ...(accountId ? read(accountLibraryPreferenceKey(accountId)) : {}),
  });
}

export const readGuestReaderPreferences = () => ({ ...legacyReaderPreferences(), ...read(guestKey) });
export const writeGuestReaderPreferences = (prefs: ReaderPreferencePatch) => write(guestKey, prefs);
export const readPendingReaderPreferences = (accountId: string) => read(pendingKey(accountId));
export const writePendingReaderPreferences = (accountId: string, prefs: ReaderPreferencePatch) => write(pendingKey(accountId), prefs);
