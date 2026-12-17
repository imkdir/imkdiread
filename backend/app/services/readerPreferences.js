const { readerPreferencePatch } = require("../../../shared/readerPreferences.mjs");

// SQL identifiers are fixed here, never derived from the request.
const fields = [
  ["pdfViewer", "pdf_viewer"],
  ["readerLayout", "reader_layout"],
  ["readerSideButton", "reader_side_button"],
  ["pdfHighlightColor", "pdf_highlight_color"],
  ["hideFocusControlsUntilHover", "hide_focus_controls_until_hover", true],
  ["conversationAccentColor", "conversation_accent_color"],
  ["conversationFontSize", "conversation_font_size"],
  ["increaseContrast", "increase_contrast", true],
  ["reduceTransparency", "reduce_transparency", true],
  ["hideConversationControlsUntilHover", "hide_conversation_controls_until_hover", true],
  ["showQuotesAsPdfClips", "show_quotes_as_pdf_clips", true],
  ["clearDictionarySearchOnOpen", "clear_dictionary_search_on_open", true],
  ["catalogueView", "catalogue_view"],
  ["focusEnabled", "focus_enabled", true],
  ["focusTopRatio", "focus_top_ratio"],
  ["focusHeightRatio", "focus_height_ratio"],
  ["readerCompanionOnRight", "reader_companion_on_right", true],
  ["defaultConversationModel", "default_conversation_model"],
  ["readerWallpaperKey", "reader_wallpaper_key"],
];
const guideFields = [
  ["maskColor", "guide_mask_color"], ["maskOpacity", "guide_mask_opacity"],
  ["stripTint", "guide_strip_tint"], ["stripOpacity", "guide_strip_opacity"],
];
const dictionaryFlag = "dictionary_search_sources_set";
const columns = [...fields.map(([, column]) => column), ...guideFields.map(([, column]) => column), dictionaryFlag];

function createReaderPreferenceStore(db) {
  const readRow = db.prepare(`SELECT ${columns.join(", ")} FROM profile_reader_preferences WHERE user_id = ?`);
  const upsert = db.prepare(`INSERT INTO profile_reader_preferences (user_id, ${columns.join(", ")})
    VALUES (?, ${columns.map(() => "?").join(", ")}) ON CONFLICT(user_id) DO UPDATE SET
    ${columns.map(column => `${column} = COALESCE(excluded.${column}, profile_reader_preferences.${column})`).join(", ")}`);
  const readSources = db.prepare(`SELECT source_id AS id, enabled FROM profile_dictionary_search_sources
    WHERE user_id = ? ORDER BY position`);
  const clearSources = db.prepare("DELETE FROM profile_dictionary_search_sources WHERE user_id = ?");
  const addSource = db.prepare(`INSERT INTO profile_dictionary_search_sources (user_id, source_id, position, enabled)
    VALUES (?, ?, ?, ?)`);
  const ownWallpaper = db.prepare("SELECT 1 FROM personal_wallpapers WHERE id = ? AND user_id = ?");

  function canSelectWallpaper(userId, key) {
    // The shared validator admits only a built-in filename or this personal route.
    if (key.startsWith("builtin:")) return true;
    const prefix = "/api/screensavers/personal/";
    return key.startsWith(prefix) && Boolean(ownWallpaper.get(key.slice(prefix.length), userId));
  }

  function read(userId) {
    const row = readRow.get(userId);
    if (!row) return {};
    const values = Object.fromEntries(fields.flatMap(([field, column, boolean]) =>
      row[column] === null ? [] : [[field, boolean ? Boolean(row[column]) : row[column]]]));
    if (row.guide_mask_color !== null) values.readingGuideAppearance = Object.fromEntries(
      guideFields.map(([field, column]) => [field, row[column]]),
    );
    if (row[dictionaryFlag] !== null) values.dictionarySearchSources = readSources.all(userId)
      .map(({ id, enabled }) => ({ id, enabled: Boolean(enabled) }));
    const admitted = readerPreferencePatch(values);
    if (admitted.readerWallpaperKey && !canSelectWallpaper(userId, admitted.readerWallpaperKey)) delete admitted.readerWallpaperKey;
    return admitted;
  }

  const hasField = (row, key) => {
    if (!row) return false;
    if (key === "readingGuideAppearance") return row.guide_mask_color !== null;
    if (key === "dictionarySearchSources") return row[dictionaryFlag] !== null;
    const field = fields.find(([name]) => name === key);
    return field !== undefined && row[field[1]] !== null;
  };

  const merge = db.transaction((userId, value, { seed = false } = {}) => {
    const patch = readerPreferencePatch(value);
    if (!Object.keys(patch).length) return null;
    if (patch.readerWallpaperKey && !canSelectWallpaper(userId, patch.readerWallpaperKey)) {
      delete patch.readerWallpaperKey;
      if (!Object.keys(patch).length) return seed ? read(userId) : null;
    }
    if (seed) {
      const row = readRow.get(userId);
      for (const key of Object.keys(patch)) if (hasField(row, key)) delete patch[key];
    }
    if (Object.keys(patch).length) {
      upsert.run(userId,
        ...fields.map(([field, , boolean]) => patch[field] === undefined ? null : boolean ? Number(patch[field]) : patch[field]),
        ...guideFields.map(([field]) => patch.readingGuideAppearance?.[field] ?? null),
        patch.dictionarySearchSources === undefined ? null : 1);
      if (patch.dictionarySearchSources !== undefined) {
        clearSources.run(userId);
        patch.dictionarySearchSources.forEach(({ id, enabled }, index) => addSource.run(userId, id, index, Number(enabled)));
      }
    }
    return read(userId);
  });
  return { read, merge: (userId, value, options) => merge.immediate(userId, value, options) };
}

module.exports = { createReaderPreferenceStore };
