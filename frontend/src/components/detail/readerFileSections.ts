import type { FileAssociationIdentity } from "../../../../shared/fileAssociation.mjs";
import type { ReaderPreviewSource } from "../../services/readerFilePreview";

import type { PublicationFileSectionEntry } from "../../domain/publicationFileSections";

export interface ReaderFileOption extends PublicationFileSectionEntry {
  detail?: string;
  gridDetail?: string;
  coverPage?: number;
  unavailable?: boolean;
  preview?: ReaderPreviewSource;
  previewRevision?: string;
  coverUrl?: string;
  fallbackCoverUrl?: string;
  startPage?: number;
}

export type ReaderFileChoice = ReaderFileOption & { association: FileAssociationIdentity };
