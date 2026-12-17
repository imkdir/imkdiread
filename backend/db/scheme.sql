CREATE TABLE IF NOT EXISTS tags (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT UNIQUE NOT NULL
);

CREATE TABLE IF NOT EXISTS publishers (
  name_key TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL
);

INSERT OR IGNORE INTO publishers (name_key, name) VALUES
  ('avenel books', 'Avenel Books'),
  ('easton press', 'Easton Press'),
  ('everyman''s library', 'Everyman''s Library'),
  ('farrar, straus and giroux', 'Farrar, Straus and Giroux'),
  ('folio society', 'Folio Society'),
  ('harpercollins', 'HarperCollins'),
  ('heritage press', 'Heritage Press'),
  ('library of america', 'Library of America'),
  ('limited editions club', 'Limited Editions Club'),
  ('modern library', 'Modern Library'),
  ('new directions publishing', 'New Directions Publishing'),
  ('new york review books', 'New York Review Books'),
  ('oxford university press', 'Oxford University Press'),
  ('penguin books', 'Penguin Books'),
  ('peter pauper press', 'Peter Pauper Press'),
  ('random house', 'Random House'),
  ('simon & schuster', 'Simon & Schuster'),
  ('vintage books', 'Vintage Books');

CREATE TABLE IF NOT EXISTS authors (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT UNIQUE NOT NULL,
  bio TEXT,
  bio_quote TEXT,
  bio_quote_source TEXT,
  goodreads_id TEXT,
  avatar_url TEXT,
  open_library_id TEXT
);

CREATE TABLE IF NOT EXISTS works (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  page_count INTEGER DEFAULT 0,
  publication_year INTEGER CHECK (publication_year IS NULL OR (typeof(publication_year) = 'integer' AND publication_year BETWEEN -9999 AND 9999 AND publication_year != 0)),
  page_one INTEGER NOT NULL DEFAULT 1,
  artwork_url TEXT,
  cover_pdf_file TEXT,
  cover_pdf_page INTEGER,
  goodreads_id TEXT,
  dropbox_link TEXT,
  amazon_asin TEXT,
  introduction TEXT,
  translators TEXT NOT NULL DEFAULT '[]',
  editors TEXT NOT NULL DEFAULT '[]'
);

-- Public metadata created from the private file picker. No file path or
-- private association data is stored in either table.
CREATE TABLE IF NOT EXISTS logical_work_creations (
  work_id TEXT PRIMARY KEY REFERENCES works(id) ON UPDATE CASCADE ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  request_hash TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS logical_work_covers (
  work_id TEXT PRIMARY KEY REFERENCES works(id) ON UPDATE CASCADE ON DELETE CASCADE,
  revision TEXT NOT NULL,
  content_type TEXT,
  bytes BLOB,
  external_url TEXT,
  CHECK ((bytes IS NOT NULL AND content_type IS NOT NULL AND external_url IS NULL) OR
         (bytes IS NULL AND content_type IS NULL AND external_url IS NOT NULL))
);

CREATE TABLE IF NOT EXISTS hosted_pdf_files (
  id TEXT PRIMARY KEY NOT NULL DEFAULT (lower(hex(randomblob(16)))),
  filename TEXT UNIQUE NOT NULL
);

CREATE TABLE IF NOT EXISTS hosted_work_files (
  id TEXT PRIMARY KEY NOT NULL DEFAULT (lower(hex(randomblob(16)))),
  work_id TEXT NOT NULL REFERENCES works(id) ON UPDATE CASCADE ON DELETE CASCADE,
  file_id TEXT NOT NULL REFERENCES hosted_pdf_files(id),
  page_start INTEGER NOT NULL DEFAULT 1 CHECK (typeof(page_start) = 'integer' AND page_start >= 1),
  page_end INTEGER CHECK (page_end IS NULL OR (typeof(page_end) = 'integer' AND page_end >= page_start)),
  page_one_marked INTEGER CHECK (page_one_marked IS NULL OR page_one_marked IN (0, 1)),
  edition TEXT,
  part_index INTEGER CHECK (part_index IS NULL OR (typeof(part_index) = 'integer' AND part_index >= 1)),
  bibliography TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_hosted_work_files_work ON hosted_work_files(work_id, file_id);
CREATE INDEX IF NOT EXISTS idx_hosted_work_files_file ON hosted_work_files(file_id, work_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_hosted_work_files_work_association ON hosted_work_files(work_id, id);

CREATE TABLE IF NOT EXISTS hosted_work_file_covers (
  association_id TEXT PRIMARY KEY NOT NULL REFERENCES hosted_work_files(id) ON DELETE CASCADE,
  revision TEXT NOT NULL,
  content_type TEXT NOT NULL,
  image BLOB NOT NULL,
  pdf_page INTEGER CHECK (pdf_page IS NULL OR (typeof(pdf_page) = 'integer' AND pdf_page >= 1))
);

CREATE TABLE IF NOT EXISTS hosted_work_volumes (
  id TEXT PRIMARY KEY NOT NULL DEFAULT (lower(hex(randomblob(16)))),
  work_id TEXT NOT NULL REFERENCES works(id) ON UPDATE CASCADE ON DELETE CASCADE,
  position INTEGER NOT NULL CHECK (typeof(position) = 'integer' AND position >= 1),
  title TEXT NOT NULL,
  UNIQUE (work_id, position),
  UNIQUE (work_id, id)
);

CREATE TABLE IF NOT EXISTS hosted_volume_work_files (
  association_id TEXT PRIMARY KEY NOT NULL,
  work_id TEXT NOT NULL,
  volume_id TEXT NOT NULL,
  FOREIGN KEY (work_id, association_id) REFERENCES hosted_work_files(work_id, id) ON UPDATE CASCADE ON DELETE CASCADE,
  FOREIGN KEY (work_id, volume_id) REFERENCES hosted_work_volumes(work_id, id) ON UPDATE CASCADE ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_hosted_volume_work_files_volume ON hosted_volume_work_files(work_id, volume_id);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'guest',
  email TEXT,
  avatar_url TEXT,
  is_email_public BOOLEAN DEFAULT 0,
  tagline TEXT,
  banner_url TEXT
);

-- Missing fields deliberately mean “no profile choice”; browser defaults
-- must not override another device's deliberate choice during initial sync.
CREATE TABLE IF NOT EXISTS profile_reader_preferences (
  user_id TEXT PRIMARY KEY NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  pdf_viewer TEXT CHECK (pdf_viewer IN ('builtin', 'pdfjs')),
  reader_layout TEXT CHECK (reader_layout IN ('continuous', 'single', 'double')),
  reader_side_button TEXT CHECK (reader_side_button IN ('lower-next', 'upper-next')),
  pdf_highlight_color TEXT CHECK (length(pdf_highlight_color) = 7 AND pdf_highlight_color GLOB '#[0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f]'),
  hide_focus_controls_until_hover INTEGER CHECK (hide_focus_controls_until_hover IN (0, 1)),
  guide_mask_color TEXT CHECK (length(guide_mask_color) = 7 AND guide_mask_color GLOB '#[0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f]'),
  guide_mask_opacity REAL CHECK (guide_mask_opacity BETWEEN 0 AND 1),
  guide_strip_tint TEXT CHECK (length(guide_strip_tint) = 7 AND guide_strip_tint GLOB '#[0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f]'),
  guide_strip_opacity REAL CHECK (guide_strip_opacity BETWEEN 0 AND 0.5),
  conversation_accent_color TEXT CHECK (length(conversation_accent_color) = 7 AND conversation_accent_color GLOB '#[0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f]'),
  conversation_font_size INTEGER CHECK (conversation_font_size BETWEEN 12 AND 24),
  increase_contrast INTEGER CHECK (increase_contrast IN (0, 1)),
  reduce_transparency INTEGER CHECK (reduce_transparency IN (0, 1)),
  hide_conversation_controls_until_hover INTEGER CHECK (hide_conversation_controls_until_hover IN (0, 1)),
  show_quotes_as_pdf_clips INTEGER CHECK (show_quotes_as_pdf_clips IN (0, 1)),
  clear_dictionary_search_on_open INTEGER CHECK (clear_dictionary_search_on_open IN (0, 1)),
  dictionary_search_sources_set INTEGER CHECK (dictionary_search_sources_set = 1),
  catalogue_view TEXT CHECK (catalogue_view IN ('grid', 'text')),
  focus_enabled INTEGER CHECK (focus_enabled IN (0, 1)),
  focus_top_ratio REAL CHECK (focus_top_ratio BETWEEN 0 AND 1),
  focus_height_ratio REAL CHECK (focus_height_ratio BETWEEN 0.12 AND 0.7),
  reader_companion_on_right INTEGER CHECK (reader_companion_on_right IN (0, 1)),
  default_conversation_model TEXT CHECK (length(default_conversation_model) BETWEEN 1 AND 128),
  reader_wallpaper_key TEXT CHECK (length(reader_wallpaper_key) BETWEEN 1 AND 250),
  CHECK ((guide_mask_color IS NULL AND guide_mask_opacity IS NULL AND guide_strip_tint IS NULL AND guide_strip_opacity IS NULL)
    OR (guide_mask_color IS NOT NULL AND guide_mask_opacity IS NOT NULL AND guide_strip_tint IS NOT NULL AND guide_strip_opacity IS NOT NULL))
) STRICT;

CREATE TABLE IF NOT EXISTS profile_dictionary_search_sources (
  user_id TEXT NOT NULL REFERENCES profile_reader_preferences(user_id) ON DELETE CASCADE,
  source_id TEXT NOT NULL CHECK (length(source_id) BETWEEN 1 AND 100),
  position INTEGER NOT NULL CHECK (position BETWEEN 0 AND 99),
  enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
  PRIMARY KEY (user_id, source_id),
  UNIQUE (user_id, position)
) STRICT;

CREATE TABLE IF NOT EXISTS user_follows (
  follower_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  followed_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (follower_id, followed_id),
  CHECK (follower_id <> followed_id)
);

CREATE INDEX IF NOT EXISTS user_follows_followed_idx ON user_follows(followed_id);

CREATE TABLE IF NOT EXISTS user_work_interactions (
  user_id TEXT,
  work_id TEXT,
  read BOOLEAN DEFAULT 0,
  liked BOOLEAN DEFAULT 0,
  shelved BOOLEAN DEFAULT 0,
  shelved_at TEXT,
  rating INTEGER DEFAULT 0,
  PRIMARY KEY (user_id, work_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (work_id) REFERENCES works(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS user_author_interactions (
  user_id TEXT,
  author_id INTEGER,
  followed BOOLEAN DEFAULT 0,
  PRIMARY KEY (user_id, author_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (author_id) REFERENCES authors(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS work_tags (
  work_id TEXT,
  tag_id INTEGER,
  FOREIGN KEY (work_id) REFERENCES works(id) ON DELETE CASCADE,
  FOREIGN KEY (tag_id) REFERENCES tags(id) ON DELETE CASCADE,
  UNIQUE (work_id, tag_id)
);

CREATE TABLE IF NOT EXISTS work_authors (
  work_id TEXT,
  author_id INTEGER,
  FOREIGN KEY (work_id) REFERENCES works(id) ON DELETE CASCADE,
  FOREIGN KEY (author_id) REFERENCES authors(id) ON DELETE CASCADE,
  UNIQUE (work_id, author_id)
);

CREATE TABLE IF NOT EXISTS work_quotes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_id TEXT,
  personal_work_id TEXT,
  private_source_membership_id TEXT CHECK (private_source_membership_id IS NULL OR
    (work_id IS NOT NULL AND personal_work_id IS NULL AND user_id IS NOT NULL)),
  local_import_id TEXT,
  quote TEXT NOT NULL,
  page_number INTEGER,
  source_pdf TEXT,
  source_association_id TEXT,
  explanation TEXT,
  quote_hidden INTEGER NOT NULL DEFAULT 0 CHECK (quote_hidden IN (0, 1)),
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (work_id) REFERENCES works(id) ON DELETE CASCADE,
  FOREIGN KEY (personal_work_id, user_id) REFERENCES library_work_memberships(id, user_id) ON DELETE CASCADE,
  CHECK ((work_id IS NOT NULL AND personal_work_id IS NULL) OR
    (work_id IS NULL AND personal_work_id IS NOT NULL AND user_id IS NOT NULL)),
  UNIQUE (personal_work_id, local_import_id)
);

-- A disposable search derivative, never an authority for quote content or access.
CREATE TABLE IF NOT EXISTS quote_semantic_embeddings (
  quote_id INTEGER PRIMARY KEY REFERENCES work_quotes(id) ON DELETE CASCADE,
  model_revision TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  vector BLOB NOT NULL CHECK (typeof(vector) = 'blob' AND length(vector) = 3072)
);

CREATE TRIGGER IF NOT EXISTS quote_semantic_embedding_invalidate
AFTER UPDATE OF quote, user_id, quote_hidden, personal_work_id, private_source_membership_id ON work_quotes
WHEN OLD.quote IS NOT NEW.quote OR OLD.user_id IS NOT NEW.user_id OR OLD.quote_hidden IS NOT NEW.quote_hidden
  OR OLD.personal_work_id IS NOT NEW.personal_work_id OR OLD.private_source_membership_id IS NOT NEW.private_source_membership_id
BEGIN
  DELETE FROM quote_semantic_embeddings WHERE quote_id = OLD.id;
END;

CREATE TABLE IF NOT EXISTS work_pdf_highlights (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  work_id TEXT REFERENCES works(id) ON DELETE CASCADE,
  personal_work_id TEXT,
  private_source_membership_id TEXT CHECK (private_source_membership_id IS NULL OR
    (work_id IS NOT NULL AND personal_work_id IS NULL)),
  text TEXT NOT NULL,
  page_number INTEGER NOT NULL CHECK (typeof(page_number) = 'integer' AND page_number >= 1),
  source_pdf TEXT,
  source_association_id TEXT,
  style TEXT NOT NULL DEFAULT 'underline' CHECK (style IN ('marker', 'underline')),
  color TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (personal_work_id, user_id) REFERENCES library_work_memberships(id, user_id) ON DELETE CASCADE,
  CHECK ((work_id IS NOT NULL AND personal_work_id IS NULL) OR
    (work_id IS NULL AND personal_work_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_work_pdf_highlights_user_work ON work_pdf_highlights(user_id, work_id);
CREATE INDEX IF NOT EXISTS idx_work_pdf_highlights_user_personal ON work_pdf_highlights(user_id, personal_work_id);
CREATE INDEX IF NOT EXISTS idx_work_pdf_highlights_user_private ON work_pdf_highlights(user_id, private_source_membership_id);

-- Regenerable shared PDF images; deleting a quote also deletes its cached images.
CREATE TABLE IF NOT EXISTS quote_pdf_previews (
  cache_key TEXT PRIMARY KEY,
  quote_id INTEGER NOT NULL REFERENCES work_quotes(id) ON DELETE CASCADE,
  source_revision TEXT NOT NULL,
  renderer_version INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('pdf-page', 'pdf-excerpt')),
  image BLOB NOT NULL CHECK (length(image) <= 8388608),
  created_at INTEGER NOT NULL,
  accessed_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_quote_pdf_previews_quote ON quote_pdf_previews(quote_id);

-- Created quote artwork is owned by the quote, not by a PDF cache entry.
CREATE TABLE IF NOT EXISTS quote_preview_assets (
  quote_id INTEGER NOT NULL REFERENCES work_quotes(id) ON DELETE CASCADE,
  variant TEXT NOT NULL CHECK (variant IN ('pdf-excerpt', 'quote-card')),
  style TEXT NOT NULL DEFAULT '',
  content_revision TEXT NOT NULL,
  image BLOB NOT NULL CHECK (length(image) <= 8388608),
  created_at INTEGER NOT NULL,
  PRIMARY KEY (quote_id, variant, style)
);

-- Historical copy receipts retained for existing artwork and legacy recovery.
CREATE TABLE IF NOT EXISTS quote_share_state (
  quote_id INTEGER PRIMARY KEY REFERENCES work_quotes(id) ON DELETE CASCADE,
  variant TEXT NOT NULL CHECK (variant IN ('pdf-excerpt', 'quote-card')),
  capability TEXT NOT NULL,
  style TEXT,
  shared_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS quote_tags (
  quote_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (quote_id) REFERENCES work_quotes(id) ON DELETE CASCADE,
  UNIQUE (quote_id, name)
);

-- Work-scoped conversation roots own transcripts independently of saved quotes.
-- The source text/page fields are immutable-at-capture evidence (not a quote FK).
CREATE TABLE IF NOT EXISTS work_conversations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_id TEXT,
  personal_work_id TEXT,
  private_source_membership_id TEXT CHECK (private_source_membership_id IS NULL OR
    (work_id IS NOT NULL AND personal_work_id IS NULL AND user_id IS NOT NULL)),
  user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL DEFAULT 'New conversation',
  source_text TEXT NOT NULL DEFAULT '',
  page_number INTEGER,
  source_pdf TEXT,
  source_association_id TEXT,
  legacy_explanation TEXT,
  legacy_tags TEXT NOT NULL DEFAULT '[]',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (work_id) REFERENCES works(id) ON DELETE CASCADE,
  FOREIGN KEY (personal_work_id, user_id) REFERENCES library_work_memberships(id, user_id) ON DELETE CASCADE,
  CHECK ((work_id IS NOT NULL AND personal_work_id IS NULL) OR
    (work_id IS NULL AND personal_work_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_work_conversations_owner ON work_conversations(user_id, work_id, personal_work_id, private_source_membership_id);

-- quote_id is a legacy wire/storage column name; it now references a conversation root.
CREATE TABLE IF NOT EXISTS conversations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  quoted_texts TEXT,
  selected_tools TEXT,
  citation_key TEXT,
  page_attachments TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  quote_id INTEGER NOT NULL,
  FOREIGN KEY (quote_id) REFERENCES work_conversations(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_conversations_quote_id ON conversations(quote_id);

-- A derived message vector is never a quote, transcript or PDF source.
CREATE TABLE IF NOT EXISTS conversation_message_embeddings (
  message_id INTEGER PRIMARY KEY REFERENCES conversations(id) ON DELETE CASCADE,
  model_revision TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  -- NULL records a tool-only message, never submitted to the provider.
  vector BLOB CHECK (vector IS NULL OR (typeof(vector) = 'blob' AND length(vector) = 3072))
);

-- Editing a turn replaces both messages in place, retaining their IDs.
CREATE TRIGGER IF NOT EXISTS conversation_message_embedding_invalidate
AFTER UPDATE OF content, role, quote_id ON conversations
WHEN NEW.content IS NOT OLD.content OR NEW.role IS NOT OLD.role OR NEW.quote_id IS NOT OLD.quote_id
BEGIN
  DELETE FROM conversation_message_embeddings WHERE message_id = OLD.id;
END;

CREATE TRIGGER IF NOT EXISTS conversation_owner_embedding_invalidate
AFTER UPDATE OF user_id ON work_conversations WHEN NEW.user_id IS NOT OLD.user_id
BEGIN
  DELETE FROM conversation_message_embeddings WHERE message_id IN
    (SELECT id FROM conversations WHERE quote_id = OLD.id);
END;

-- Creation receipts survive deletion of the created object. A replay must
-- never silently create a replacement for an already committed operation.
CREATE TABLE IF NOT EXISTS quote_creation_receipts (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  request_id TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  quote_id INTEGER NOT NULL,
  PRIMARY KEY (user_id, request_id)
);

CREATE TABLE IF NOT EXISTS hosted_upload_receipts (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  request_id TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  association_id TEXT NOT NULL,
  association_witness TEXT NOT NULL,
  physical_witness TEXT NOT NULL,
  PRIMARY KEY (user_id, request_id)
);

CREATE TABLE IF NOT EXISTS hosted_upload_intents (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  request_id TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  work_id TEXT NOT NULL,
  filename TEXT NOT NULL,
  physical_witness TEXT NOT NULL,
  PRIMARY KEY (user_id, request_id)
);

-- Successful chat operations are recorded in the same transaction as their turns.
-- No quote FK: retain a tombstone after quote deletion, until the account is deleted.
CREATE TABLE IF NOT EXISTS quote_chat_receipts (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  request_id TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  quote_id INTEGER NOT NULL,
  user_entry_id INTEGER NOT NULL,
  assistant_entry_id INTEGER NOT NULL,
  revision TEXT NOT NULL,
  model TEXT NOT NULL,
  notice TEXT,
  tool TEXT NOT NULL,
  PRIMARY KEY (user_id, request_id)
);

-- Derived discussion only. Original conversation rows remain authoritative.
CREATE TABLE IF NOT EXISTS quote_chat_checkpoints (
  quote_id INTEGER NOT NULL REFERENCES work_conversations(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  policy_version INTEGER NOT NULL,
  covered_entries INTEGER NOT NULL CHECK (covered_entries >= 2),
  prefix_hash TEXT NOT NULL,
  summary TEXT NOT NULL CHECK (length(CAST(summary AS BLOB)) <= 16384),
  PRIMARY KEY (quote_id, user_id)
);

-- Do not retain derived text after a conversation edit or deletion. Appends
-- preserve the covered prefix, and the service also verifies its exact hash.
CREATE TRIGGER IF NOT EXISTS quote_chat_checkpoint_conversation_update
AFTER UPDATE ON conversations BEGIN
  DELETE FROM quote_chat_checkpoints WHERE quote_id IN (OLD.quote_id, NEW.quote_id);
END;
CREATE TRIGGER IF NOT EXISTS quote_chat_checkpoint_conversation_delete
AFTER DELETE ON conversations BEGIN
  DELETE FROM quote_chat_checkpoints WHERE quote_id = OLD.quote_id;
END;
CREATE TRIGGER IF NOT EXISTS quote_chat_checkpoint_source_update
AFTER UPDATE OF source_text, page_number ON work_conversations
WHEN OLD.source_text IS NOT NEW.source_text OR OLD.page_number IS NOT NEW.page_number BEGIN
  DELETE FROM quote_chat_checkpoints WHERE quote_id = OLD.id;
END;

-- Durable, owner-scoped terminal response state. No failed prompt or provider error is retained.
CREATE TABLE IF NOT EXISTS quote_chat_context_limits (
  quote_id INTEGER NOT NULL REFERENCES work_conversations(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  revision TEXT NOT NULL,
  request_id TEXT,
  PRIMARY KEY (quote_id, user_id)
);

-- A change to the actual transcript retires the error, even if the edit is
-- later reverted. Reads also verify the complete conversation revision.
CREATE TRIGGER IF NOT EXISTS quote_chat_limit_conversation_insert
AFTER INSERT ON conversations BEGIN
  DELETE FROM quote_chat_context_limits WHERE quote_id = NEW.quote_id;
END;
CREATE TRIGGER IF NOT EXISTS quote_chat_limit_conversation_update
AFTER UPDATE ON conversations BEGIN
  DELETE FROM quote_chat_context_limits WHERE quote_id IN (OLD.quote_id, NEW.quote_id);
END;
CREATE TRIGGER IF NOT EXISTS quote_chat_limit_conversation_delete
AFTER DELETE ON conversations BEGIN
  DELETE FROM quote_chat_context_limits WHERE quote_id = OLD.quote_id;
END;
CREATE TRIGGER IF NOT EXISTS quote_chat_limit_source_update
AFTER UPDATE OF source_text, page_number, legacy_explanation ON work_conversations
WHEN OLD.source_text IS NOT NEW.source_text OR OLD.page_number IS NOT NEW.page_number OR OLD.legacy_explanation IS NOT NEW.legacy_explanation BEGIN
  DELETE FROM quote_chat_context_limits WHERE quote_id = OLD.id;
END;

CREATE TABLE IF NOT EXISTS quote_prompts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  brief TEXT,
  prompt TEXT NOT NULL,
  source_prompt TEXT,
  UNIQUE(user_id, prompt)
);

CREATE TABLE IF NOT EXISTS user_reading_activities (
  history_hidden INTEGER NOT NULL DEFAULT 0 CHECK (history_hidden IN (0, 1)),
  book_leaf_id TEXT,
  user_id TEXT,
  work_id TEXT,
  notes TEXT,
  association_id TEXT,
  file_context TEXT,
  current_page INTEGER,
  page_count INTEGER,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (work_id) REFERENCES works(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS user_reading_activities_user_date_idx
ON user_reading_activities(user_id, date(created_at));
CREATE INDEX IF NOT EXISTS reading_activity_association_idx
ON user_reading_activities(user_id, work_id, association_id, created_at);

CREATE TABLE IF NOT EXISTS user_work_alerts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  work_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  active BOOLEAN DEFAULT 1,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  fulfilled_at DATETIME,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (work_id) REFERENCES works(id) ON DELETE CASCADE,
  UNIQUE (user_id, work_id, kind)
);

CREATE TABLE IF NOT EXISTS user_notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  type TEXT NOT NULL,
  work_id TEXT,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  payload TEXT,
  read_at DATETIME,
  archived_at DATETIME,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (work_id) REFERENCES works(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS vocabularies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  work_id TEXT,
  personal_work_id TEXT,
  private_context INTEGER NOT NULL DEFAULT 0 CHECK (private_context IN (0, 1)),
  word TEXT NOT NULL,
  word_data TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (work_id) REFERENCES works(id) ON DELETE CASCADE,
  FOREIGN KEY (personal_work_id, user_id) REFERENCES library_work_memberships(id, user_id) ON DELETE CASCADE,
  CHECK ((work_id IS NOT NULL) <> (personal_work_id IS NOT NULL)),
  UNIQUE (user_id, work_id, word, private_context),
  UNIQUE (user_id, personal_work_id, word)
);

-- Account-private membership is not another Work. Canonical metadata lives in works.
-- Unlinked historical memberships retain their metadata until explicitly assigned.
CREATE TABLE IF NOT EXISTS library_work_memberships (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  logical_work_id TEXT REFERENCES works(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  metadata TEXT NOT NULL,
  provenance TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (user_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_library_membership_logical ON library_work_memberships(user_id, logical_work_id);
CREATE INDEX IF NOT EXISTS idx_library_membership_work ON library_work_memberships(logical_work_id);

CREATE TABLE IF NOT EXISTS personal_catalogue_work_authors (
  user_id TEXT NOT NULL,
  work_id TEXT NOT NULL,
  author_id INTEGER NOT NULL REFERENCES authors(id) ON DELETE CASCADE,
  position INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, work_id, author_id),
  FOREIGN KEY (user_id, work_id) REFERENCES library_work_memberships(user_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_personal_catalogue_work_authors_author ON personal_catalogue_work_authors(author_id);

CREATE TABLE IF NOT EXISTS personal_catalogue_pdf_files (
  user_id TEXT NOT NULL,
  id TEXT NOT NULL DEFAULT (lower(hex(randomblob(16)))),
  source_id TEXT NOT NULL,
  path TEXT NOT NULL,
  PRIMARY KEY (user_id, id),
  UNIQUE (user_id, source_id, path),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS personal_catalogue_work_files (
  user_id TEXT NOT NULL,
  id TEXT NOT NULL DEFAULT (lower(hex(randomblob(16)))),
  work_id TEXT NOT NULL,
  file_id TEXT NOT NULL,
  edition TEXT NOT NULL,
  edition_label TEXT,
  bibliography TEXT NOT NULL DEFAULT '{}',
  part_index INTEGER CHECK (part_index IS NULL OR (typeof(part_index) = 'integer' AND part_index >= 1)),
  volume_index INTEGER CHECK (volume_index IS NULL OR (typeof(volume_index) = 'integer' AND volume_index >= 1)),
  page_start INTEGER NOT NULL DEFAULT 1 CHECK (typeof(page_start) = 'integer' AND page_start >= 1),
  page_end INTEGER CHECK (page_end IS NULL OR (typeof(page_end) = 'integer' AND page_end >= page_start)),
  page_one_marked INTEGER CHECK (page_one_marked IS NULL OR page_one_marked IN (0, 1)),
  PRIMARY KEY (user_id, id),
  FOREIGN KEY (user_id, work_id) REFERENCES library_work_memberships(user_id, id) ON DELETE CASCADE,
  FOREIGN KEY (user_id, file_id) REFERENCES personal_catalogue_pdf_files(user_id, id)
);
CREATE INDEX IF NOT EXISTS idx_personal_catalogue_work_files_work ON personal_catalogue_work_files(user_id, work_id, file_id);
CREATE INDEX IF NOT EXISTS idx_personal_catalogue_work_files_file ON personal_catalogue_work_files(user_id, file_id, work_id);

-- Inserted paper leaves follow their exact PDF association, independently
-- of reading-progress bookmarks and Work bibliography.
CREATE TABLE IF NOT EXISTS reader_book_leaves (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  hosted_association_id TEXT REFERENCES hosted_work_files(id) ON DELETE CASCADE,
  private_association_id TEXT,
  page_number INTEGER NOT NULL CHECK (typeof(page_number) = 'integer' AND page_number >= 1),
  note TEXT NOT NULL CHECK (length(note) <= 64000),
  cover TEXT,
  deleted INTEGER NOT NULL DEFAULT 0 CHECK (deleted IN (0, 1)),
  side TEXT NOT NULL DEFAULT 'right' CHECK (side IN ('right', 'left')),
  revision INTEGER NOT NULL DEFAULT 1 CHECK (typeof(revision) = 'integer' AND revision >= 1),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, id),
  FOREIGN KEY (user_id, private_association_id) REFERENCES personal_catalogue_work_files(user_id, id) ON DELETE CASCADE,
  CHECK ((hosted_association_id IS NOT NULL AND private_association_id IS NULL) OR
         (hosted_association_id IS NULL AND private_association_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_reader_book_leaves_hosted ON reader_book_leaves(user_id, hosted_association_id);
CREATE INDEX IF NOT EXISTS idx_reader_book_leaves_private ON reader_book_leaves(user_id, private_association_id);

CREATE TABLE IF NOT EXISTS personal_catalogue_file_covers (
  user_id TEXT NOT NULL,
  association_id TEXT NOT NULL,
  revision TEXT NOT NULL,
  content_type TEXT NOT NULL,
  bytes BLOB NOT NULL,
  pdf_page INTEGER,
  PRIMARY KEY (user_id, association_id),
  FOREIGN KEY (user_id, association_id) REFERENCES personal_catalogue_work_files(user_id, id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS personal_catalogue_covers (
  work_id TEXT PRIMARY KEY REFERENCES library_work_memberships(id) ON DELETE CASCADE,
  content_type TEXT NOT NULL,
  bytes BLOB NOT NULL
);

CREATE TABLE IF NOT EXISTS personal_wallpapers (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  content_type TEXT NOT NULL,
  bytes BLOB NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_personal_wallpapers_user ON personal_wallpapers(user_id, created_at);

CREATE TABLE IF NOT EXISTS personal_wallpaper_thumbnails (
  wallpaper_id TEXT PRIMARY KEY REFERENCES personal_wallpapers(id) ON DELETE CASCADE,
  content_type TEXT NOT NULL,
  bytes BLOB NOT NULL
);

CREATE TABLE IF NOT EXISTS user_removed_builtin_photos (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  filename TEXT NOT NULL,
  removed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, filename)
);

CREATE TABLE IF NOT EXISTS dropbox_oauth_requests (
  state_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS dropbox_connections (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  account_id TEXT NOT NULL,
  refresh_token TEXT NOT NULL,
  access_token TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  folder_path TEXT,
  folder_name TEXT,
  folder_id TEXT,
  source_id TEXT,
  selected_folders TEXT
);

-- Explicitly shared Work Info image; no activity records or file permissions.
CREATE TABLE IF NOT EXISTS work_share_snapshots (
  token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  work_id TEXT NOT NULL REFERENCES works(id) ON UPDATE CASCADE ON DELETE CASCADE,
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  image BLOB NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS work_share_snapshots_user_date ON work_share_snapshots(user_id, created_at);

-- Short identifiers are opaque aliases, not new authorization grants.
CREATE TABLE IF NOT EXISTS quote_share_links (
  token TEXT PRIMARY KEY,
  quote_id INTEGER NOT NULL REFERENCES work_quotes(id) ON DELETE CASCADE,
  capability TEXT NOT NULL,
  variant TEXT CHECK (variant IN ('pdf-excerpt', 'quote-card')),
  style TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (quote_id, capability)
);
CREATE TABLE IF NOT EXISTS work_share_links (
  token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  work_id TEXT NOT NULL REFERENCES works(id) ON UPDATE CASCADE ON DELETE CASCADE,
  snapshot_token TEXT REFERENCES work_share_snapshots(token) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS work_share_links_plain ON work_share_links(user_id, work_id) WHERE snapshot_token IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS work_share_links_snapshot ON work_share_links(snapshot_token) WHERE snapshot_token IS NOT NULL;
