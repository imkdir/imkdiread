import type { FileBibliography, HostedAssociationFields } from "./domain/catalogue";
import type { ReadingRange } from "../../shared/readingRange.mjs";

export interface Quote {
  id: number;
  work_id: string;
  logical_work_id?: string;
  user_id?: string | null;
  quote: string;
  tags?: string[];
  page_number?: number | null;
  source_pdf?: string | null;
  source_association_id?: string | null;
  created_at: string;
  work?: Work | null;
  explanation?: string | null;
  has_conversation?: boolean;
}

export interface ConversationMessage {
  id: number;
  role: "user" | "assistant" | "meta";
  content: string;
  quoted_texts?: string[];
  page_attachments?: import("./services/quotePageContext").PageAttachment[];
  citation_key?: string;
  selected_tools?: import("./utils/conversationPrompts").SelectedConversationTool[];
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

export type { FileBibliography } from "./domain/catalogue";

export interface CatalogueFileDetails extends FileBibliography, HostedAssociationFields {
  association_version?: string;
  volume_index: number | null;
  part_index?: number | null;
  edition: string | null;
  page_one_marked?: number | null;
  cover_revision: string | null;
  cover_url: string | null;
  cover_pdf_page: number | null;
}

// API/read presentation projection; not the canonical logical Work entity.
export interface WorkProjection {
  id: string;
  personal?: boolean;
  logical_work_id?: string;
  title: string;
  files?: Record<string, string>;
  file_info?: Record<string, { page_one?: number; edition?: string; cover_url?: string }>;
  volumes?: {
    id: string;
    position: number;
    title: string;
    files: { association_id: string; filename: string; page_range: ReadingRange }[];
  }[];
  file_associations?: CatalogueFileDetails[];
  publication_counts?: { volumes: number; editions: number; files: number; allGrouped: boolean };
  /** Current single-publication extent for a personal Work projection. */
  publication_page_count?: number;
  file_progress?: Record<string, { current_page: number; page_count: number; created_at: string }>;
  file_bookmarks?: Record<string, number[]>;
  progress_association_id?: string | null;
  current_page?: number;
  progress_saved_at?: string | null;
  progress_page_range?: ReadingRange;
  goodreads_id?: string | null;
  cover_img_url?: string | null;
  background_img_url?: string | null;
  metadata_version?: string;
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
