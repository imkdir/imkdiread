import type { AccountScope } from "./accountScope";

export type GenreEdit = {
  oldName: string;
  newName: string | null;
  metadataVersion?: { id: string; before: string; after: string };
};

const key = (name: string) => name.trim().toLowerCase();
type GenreSession = { changes: GenreEdit[]; listeners: Set<(change: GenreEdit) => void> };
const sessions = new WeakMap<AccountScope, GenreSession>();

function genreSession(scope: AccountScope) {
  let session = sessions.get(scope);
  if (!session) {
    session = { changes: [], listeners: new Set() };
    sessions.set(scope, session);
  }
  return session;
}

export function listenForGenreEdits(scope: AccountScope, listener: (change: GenreEdit) => void) {
  const { listeners } = genreSession(scope);
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function recordGenreEdit(scope: AccountScope, edit: GenreEdit) {
  const session = genreSession(scope);
  session.changes.push(edit);
  for (const listener of session.listeners) listener(edit);
}

export function applyGenreEdit(tags: readonly string[], edit: GenreEdit): string[] {
  const changed = key(edit.oldName);
  if (!tags.some(tag => key(tag) === changed)) return [...tags];
  const seen = new Set<string>();
  return tags.flatMap(tag => {
    const next = key(tag) === changed ? edit.newName : tag;
    if (next === null || seen.has(key(next))) return [];
    seen.add(key(next));
    return [next];
  });
}

export function reconcileGenreSuggestions(scope: AccountScope, tags: string[]) {
  return (sessions.get(scope)?.changes ?? []).reduce((list, edit) => applyGenreEdit(list, edit), tags);
}
