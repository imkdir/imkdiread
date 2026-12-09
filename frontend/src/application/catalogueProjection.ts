import type { CatalogueFile } from "../domain/catalogue";
import type { CatalogueWork } from "./catalogueRecords";
import { publicationCounts, singlePublicationPageCount } from "../domain/publication";
import { createAssociationIndex, type FileAssociation } from "../domain/fileAssociations";
import { personalReaderId } from "../../../shared/readerIdentity.mjs";
import type { PersonalWorkActivity, PersonalWorkProgress } from "../domain/readingHistory";
import type { WorkProjection } from "../types";

export type LogicalFileAssociation = FileAssociation<CatalogueWork, CatalogueFile>;
export const catalogueAssociationIndex = createAssociationIndex<CatalogueFile, CatalogueWork>();

// A read projection is not an editable Work or physical resource identity.
export function catalogueSearchWork(work: CatalogueWork, activity?: PersonalWorkActivity, progress?: PersonalWorkProgress, selectedFile?: CatalogueFile): WorkProjection {
  return { id: personalReaderId(work.id), title: work.title, authors: work.authors, translators: work.translators, editors: work.editors, volumes: work.volumes, publication_counts: publicationCounts({ volumes: work.volumes, file_associations: work.hostedFiles }, work.files), publication_page_count: singlePublicationPageCount(work.hostedFiles, work.files), display_file: selectedFile ?? work.files.find(file => file.associationId === progress?.associationId), tags: work.tags,
    introduction: work.description, cover_img_url: work.coverUrl || "", page_one: work.pageOne ?? 1, publication_year: work.publicationYear, page_count: 0,
    current_page: progress?.page, progress_association_id: progress?.associationId, progress_saved_at: progress?.savedAt, progress_page_range: progress?.pageRange,
    personal: true, logical_work_id: work.catalogueWorkId, ...(work.catalogueWorkId ? work.activity : activity) };
}
