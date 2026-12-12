import type { QuoteSourceRecord, PageAttachment } from "../../shared/knowledgeIdentity.mjs";
import type { FileBibliography, PublicationVolume, PublicationCounts } from "./domain/catalogue";
import type { CatalogueFileDetails } from "./application/catalogueRecords";
import type { SelectedConversationTool } from "./domain/knowledge";
import type { ReadingRange } from "../../shared/readingRange.mjs";

export interface Quote extends QuoteSourceRecord {
  id: number;
  work_id: string;
  logical_work_id?: string;
  user_id?: string | null;
  quote: string;
  tags?: string[];
  created_at: string;
  work?: Work | null;
  explanation?: string | null;
  has_conversation?: boolean;
  quote_hidden?: 0 | 1;
}

/** Conversation root projection. Legacy wire names remain for receipt compatibility. */
export interface WorkConversationRecord extends QuoteSourceRecord {
  id: number;
  work_id: string;
  logical_work_id?: string;
  user_id?: string | null;
  quote: string;
  tags?: string[];
  created_at: string;
  work?: Work | null;
  conversation_title?: string | null;
}

export interface ConversationMessage {
  id: number;
  role: "user" | "assistant" | "meta";
  content: string;
  quoted_texts?: string[];
  page_attachments?: PageAttachment[];
  citation_key?: string;
  selected_tools?: SelectedConversationTool[];
  created_at: string;
  quote_id: number;
  meta_type?: "model" | "fallback";
  meta_detail?: string;
  meta_display?: "divider";
}

export interface ReadingActivity {
  user_id?: string | null;
  work_id: string;
  notes?: string | null;
  current_page?: number | null;
  page_count?: number | null;
  created_at: string;
  work?: Work | null;
}

export interface AuthorQuotation {
  text: string;
  source: string;
}

// API/read presentation projection; not the canonical logical Work entity.
export interface WorkProjection {
  id: string;
  personal?: boolean;
  logical_work_id?: string;
  title: string;
  files?: Record<string, string>;
  file_info?: Record<string, { page_one?: number; edition?: string; cover_url?: string }>;
  volumes?: PublicationVolume[];
  file_associations?: CatalogueFileDetails[];
  publication_counts?: PublicationCounts;
  /** Current single-publication extent for a personal Work projection. */
  publication_page_count?: number;
  file_progress?: Record<string, { current_page: number; page_count: number; created_at: string }>;
  file_bookmarks?: Record<string, number[]>;
  progress_association_id?: string | null;
  current_page?: number;
  progress_saved_at?: string | null;
  progress_page_range?: ReadingRange;
  goodreads_id?: string | null;
  artwork_url?: string | null;
  cover_img_url?: string | null;
  background_img_url?: string | null;
  metadata_version?: string;
  cover_version?: string | null;
  file_details?: { version: string | null; files: CatalogueFileDetails[] };
  file_versions?: Record<string, string | null>;
  file_document_versions?: Record<string, string | undefined>;
  amazon_asin?: string | null;
  tags: string[];
  authors: string[];
  translators?: string[];
  editors?: string[];
  display_file?: FileBibliography & { associationId?: string; coverUrl?: string; pageRange?: ReadingRange; editionLabel?: string | null; volumeIndex?: number | null; partIndex?: number | null };
  author_avatars?: Record<string, string>;
  author_bios?: Record<string, string>;
  author_quotes?: Record<string, AuthorQuotation>;
  introduction?: string | null;
  page_one?: number;
  publication_year?: number | null;
  cover_pdf_file?: string | null;
  cover_pdf_page?: number | null;
  page_count: number;
  file_id?: string | null;
  read?: boolean;
  liked?: boolean;
  shelved?: boolean;
  rating?: number;
  quotes?: Quote[];
}

// Compatibility name for existing presentation consumers.
export type Work = WorkProjection;

export interface User {
  id: string;
  username: string;
  role: "admin" | "guest";
  email?: string | null;
  is_email_public?: boolean | null;
  avatar_url?: string | null;
}

export interface InboxNotification {
  id: number;
  type: string;
  work_id?: string | null;
  title: string;
  body: string;
  payload?: Record<string, unknown> | null;
  read_at?: string | null;
  created_at: string;
}

export interface ExploreResponse {
  showcase: Work[];
  catalogue: {
    with_cover: Work[];
    without_cover: Work[];
  };
}
