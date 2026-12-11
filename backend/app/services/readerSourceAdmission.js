class QuoteServiceError extends Error {
  constructor(statusCode, message) {
    super(message);
    this.name = "QuoteServiceError";
    this.statusCode = statusCode;
  }
}

function asQuoteServiceError(statusCode, message) {
  return new QuoteServiceError(statusCode, message);
}

// Source validation is shared by independent quotation and conversation owners.
function createReaderSourceAdmission({ db, workService }) {
  function normalizePageNumberInput(pageNumberRaw) {
    const pageNumber =
      pageNumberRaw === null ||
      pageNumberRaw === undefined ||
      `${pageNumberRaw}`.trim() === ""
        ? null
        : workService.normalizePageNumber(pageNumberRaw);
    const hasExplicitPageNumber =
      pageNumberRaw !== undefined &&
      pageNumberRaw !== null &&
      `${pageNumberRaw}`.trim() !== "";

    return { pageNumber, hasExplicitPageNumber };
  }

  function validatePersonalSource(userId, workId, associationId, pageNumber) {
    if (!workId || !pageNumber || typeof associationId !== "string" || !/^[a-f0-9]{32}$/.test(associationId)) {
      throw asQuoteServiceError(400, "Choose a PDF link and page from this personal Work.");
    }
    const matched = db.prepare(`SELECT 1 FROM personal_catalogue_work_files
      WHERE user_id = ? AND work_id = ? AND id = ? AND page_start <= ? AND (page_end IS NULL OR page_end >= ?)`)
      .get(userId, workId, associationId, pageNumber, pageNumber);
    if (!matched) throw asQuoteServiceError(400, "The quote’s PDF link or page is unavailable for this Work.");
  }

  function validateQuoteSource(work, userId, pageNumber, sourcePdf, sourceAssociationId) {
    if (sourcePdf != null && (work.personal || !pageNumber || typeof sourcePdf !== "string" ||
        !workService.hostedPdfs.sourcesForPage(work.storageId, pageNumber, sourcePdf).length)) {
      throw asQuoteServiceError(400, "Choose a page from a linked PDF for this Work.");
    }
    if (sourceAssociationId != null) validatePersonalSource(userId, work.personal ? work.storageId : null, sourceAssociationId, pageNumber);
  }

  return { normalizePageNumberInput, validateQuoteSource };
}

module.exports = { QuoteServiceError, asQuoteServiceError, createReaderSourceAdmission };
