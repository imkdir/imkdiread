const { fileBibliography, readBibliography } = require("../utils/bibliography");
const { rememberPublisher } = require("./publisherDirectory");
const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");

function isHostedPdfFilename(name) {
  return typeof name === "string" && name === path.basename(name) && !name.startsWith(".") &&
    !/[\\\x00-\x1f\x7f]/.test(name) && /\.pdf$/i.test(name);
}

function createHostedPdfFiles({ db, directory }) {
  const imported = db.prepare("SELECT 1 FROM hosted_pdf_legacy_import WHERE id = 1");
  const markImported = db.prepare("INSERT INTO hosted_pdf_legacy_import (id) VALUES (1)");
  const pendingFilenames = db.prepare("SELECT DISTINCT filename FROM hosted_upload_intents");
  const workExists = db.prepare("SELECT 1 FROM works WHERE id = ?");
  const listWorks = db.prepare("SELECT id FROM works");
  const savedFileSources = db.prepare(`SELECT id AS work_id, cover_pdf_file AS filename FROM works WHERE cover_pdf_file IS NOT NULL
    UNION SELECT q.work_id, q.source_pdf FROM work_quotes q JOIN works w ON w.id = q.work_id WHERE q.source_pdf IS NOT NULL
    UNION SELECT c.work_id, c.source_pdf FROM work_conversations c JOIN works w ON w.id = c.work_id WHERE c.source_pdf IS NOT NULL`);
  const findFile = db.prepare("SELECT id FROM hosted_pdf_files WHERE filename = ?");
  const insertFile = db.prepare("INSERT INTO hosted_pdf_files (filename) VALUES (?) RETURNING id");
  const attachFile = db.prepare("INSERT INTO hosted_work_files (work_id, file_id) VALUES (?, ?) RETURNING id");
  const detachFile = db.prepare("DELETE FROM hosted_work_files WHERE id = ?");
  const evictWorkPreviews = db.prepare(`DELETE FROM quote_pdf_previews WHERE quote_id IN
    (SELECT id FROM work_quotes WHERE work_id = ?)`);
  const published = db.prepare(`SELECT 1 FROM hosted_pdf_files f JOIN hosted_work_files a ON a.file_id = f.id
    WHERE f.filename = ? LIMIT 1`);
  const linksForWork = db.prepare(`SELECT a.id AS association_id, a.file_id, a.page_start, a.page_end, f.filename
    FROM hosted_work_files a JOIN hosted_pdf_files f ON f.id = a.file_id
    WHERE a.work_id = @workId AND (@filename IS NULL OR f.filename = @filename)
      AND (@page IS NULL OR (a.page_start <= @page AND (a.page_end IS NULL OR a.page_end >= @page)))
    ORDER BY f.filename, a.id`);
  const volumesForWork = db.prepare(`SELECT v.id, v.position, v.title, a.id AS association_id, a.page_start, a.page_end, f.filename
    FROM hosted_work_volumes v
    LEFT JOIN hosted_volume_work_files l ON l.work_id = v.work_id AND l.volume_id = v.id
    LEFT JOIN hosted_work_files a ON a.work_id = l.work_id AND a.id = l.association_id
    LEFT JOIN hosted_pdf_files f ON f.id = a.file_id
    WHERE v.work_id = ? ORDER BY v.position, f.filename, a.page_start, a.id`);
  const volumeRows = db.prepare("SELECT id, position, title FROM hosted_work_volumes WHERE work_id = ? ORDER BY position");
  const fileDetailRows = db.prepare(`SELECT a.id, f.filename, a.bibliography, a.edition, a.part_index, a.page_start, a.page_end, a.page_one_marked, l.volume_id,
      v.position AS volume_index, c.revision AS cover_revision, c.pdf_page AS cover_pdf_page
    FROM hosted_work_files a JOIN hosted_pdf_files f ON f.id = a.file_id
    LEFT JOIN hosted_volume_work_files l ON l.work_id = a.work_id AND l.association_id = a.id
    LEFT JOIN hosted_work_volumes v ON v.work_id = l.work_id AND v.id = l.volume_id
    LEFT JOIN hosted_work_file_covers c ON c.association_id = a.id
    WHERE a.work_id = ? ORDER BY f.filename, a.id`);
  const findVolume = db.prepare("SELECT id FROM hosted_work_volumes WHERE work_id = ? AND position = ?");
  const insertVolume = db.prepare("INSERT INTO hosted_work_volumes (work_id, position, title) VALUES (?, ?, ?) RETURNING id");
  const updateFileDetails = db.prepare("UPDATE hosted_work_files SET edition = ?, part_index = ?, page_start = ?, page_end = ?, page_one_marked = ? WHERE id = ? AND work_id = ?");
  const assignVolume = db.prepare(`INSERT INTO hosted_volume_work_files (association_id, work_id, volume_id) VALUES (?, ?, ?)
    ON CONFLICT (association_id) DO UPDATE SET volume_id = excluded.volume_id`);
  const unassignVolume = db.prepare("DELETE FROM hosted_volume_work_files WHERE association_id = ? AND work_id = ?");
  const coverSource = db.prepare(`SELECT c.revision
    FROM hosted_work_files a LEFT JOIN hosted_work_file_covers c ON c.association_id = a.id WHERE a.work_id = ? AND a.id = ?`);
  const saveCover = db.prepare(`INSERT INTO hosted_work_file_covers (association_id, revision, content_type, image, pdf_page)
    VALUES (?, ?, ?, ?, ?) ON CONFLICT(association_id) DO UPDATE SET revision = excluded.revision,
    content_type = excluded.content_type, image = excluded.image, pdf_page = excluded.pdf_page`);
  const deleteCover = db.prepare("DELETE FROM hosted_work_file_covers WHERE association_id = ?");
  const getFileCover = db.prepare("SELECT image, content_type FROM hosted_work_file_covers WHERE association_id = ? AND revision = ?");
  let present = new Set();

  function fileStat(filename) {
    if (!isHostedPdfFilename(filename)) return null;
    try {
      const stat = fs.lstatSync(path.join(directory, filename));
      if (!stat.isFile()) return null;
      fs.accessSync(path.join(directory, filename), fs.constants.R_OK);
      return stat;
    } catch (error) {
      if (["ENOENT", "ENOTDIR", "ENAMETOOLONG", "EACCES", "EPERM", "EIO", "ESTALE"].includes(error.code)) return null;
      throw error;
    }
  }

  const importLegacyLinks = db.transaction((filenames) => {
    if (imported.get()) return;
    // A file awaiting its upload receipt already has an owner and destination.
    const claimed = new Set(pendingFilenames.pluck().all());
    const legacyFiles = filenames.filter(filename => !claimed.has(filename));
    if (!legacyFiles.length) return;
    const ordered = listWorks.all().map(({ id }) => id).sort((a, b) => b.length - a.length);
    if (!ordered.length) return;
    const knownOwners = new Map();
    for (const { work_id, filename } of savedFileSources.all()) {
      if (!isHostedPdfFilename(filename)) continue;
      const owners = knownOwners.get(filename) ?? new Set();
      owners.add(work_id);
      knownOwners.set(filename, owners);
    }
    const onDisk = new Set(legacyFiles);
    for (const filename of new Set([...legacyFiles, ...knownOwners.keys()])) {
      if (claimed.has(filename) || findFile.get(filename)) continue;
      const stem = filename.slice(0, -4);
      const strict = ordered.find((id) => stem === id || stem.startsWith(id + "_") || stem.startsWith(id + "-"));
      const loose = strict ? [] : ordered.filter((id) => stem.startsWith(id));
      const inferred = strict ?? (loose.length === 1 ? loose[0] : undefined);
      const saved = knownOwners.get(filename);
      const [recorded] = saved?.size === 1 ? saved : [];
      // An available file keeps its legacy catalogue owner. Recover missing
      // files only from an unambiguous Work reference, without guessing a new owner.
      const owner = onDisk.has(filename) ? inferred ?? recorded : (!inferred || inferred === recorded ? recorded : undefined);
      if (owner) attachFile.get(owner, insertFile.get(filename).id);
    }
    markImported.run();
  });

  const legacyRangesMigrated = db.prepare("SELECT 1 FROM file_range_legacy_migration WHERE kind = 'hosted'");
  const migrateLegacyRanges = db.transaction(() => {
    if (legacyRangesMigrated.get()) return;
    db.exec(`UPDATE hosted_work_files AS a SET
      page_start = (SELECT max(1, coalesce(w.page_one, 1)) FROM works w WHERE w.id = a.work_id),
      page_end = (SELECT CASE WHEN w.page_count >= max(1, coalesce(w.page_one, 1)) THEN w.page_count ELSE NULL END FROM works w WHERE w.id = a.work_id)
      WHERE a.page_start = 1 AND a.page_end IS NULL
        AND (SELECT count(*) FROM hosted_work_files x WHERE x.work_id = a.work_id) = 1`);
    db.prepare("INSERT INTO file_range_legacy_migration(kind) VALUES ('hosted')").run();
  });

  function refresh() {
    let entries;
    try { entries = fs.readdirSync(directory); }
    catch (error) {
      if (error.code !== "ENOENT") throw error;
      entries = [];
    }
    const files = entries.filter((name) => fileStat(name)).sort();
    const workCount = db.prepare("SELECT count(*) AS count FROM works").pluck().get();
    // The mount can be missing or empty at startup. Wait until there is a
    // real inventory and catalogue to reconcile before consuming the import.
    if (!imported.get() && files.length && workCount) importLegacyLinks.immediate(files);
    if (imported.get() && !legacyRangesMigrated.get()) migrateLegacyRanges.immediate();
    present = new Set(files);
    const linked = db.prepare("SELECT a.work_id, f.filename FROM hosted_work_files a JOIN hosted_pdf_files f ON f.id = a.file_id").all();
    return {
      total_work_count: workCount,
      total_file_count: files.length,
      works_with_files_count: new Set(linked.filter(({ filename }) => present.has(filename)).map(({ work_id }) => work_id)).size,
    };
  }

  function namesForWork(workId) {
    return [...new Set(linksForWork.all({ workId, filename: null, page: null })
      .map(({ filename }) => filename).filter((filename) => Boolean(fileStat(filename))))];
  }

  function volumes(workId) {
    const groups = new Map();
    for (const { id, position, title, association_id, filename, page_start, page_end } of volumesForWork.all(workId)) {
      const volume = groups.get(id) ?? { id, position, title, files: [] };
      if (association_id) volume.files.push({ association_id, filename, page_range: { start: page_start, end: page_end } });
      groups.set(id, volume);
    }
    return [...groups.values()];
  }

  function associationsForWork(workId) {
    return fileDetailRows.all(workId).map(serializeFile);
  }

  function serializeFile(file) {
    const { bibliography, ...details } = file;
    return { ...details, ...readBibliography(bibliography), association_version: createHash("sha256").update(JSON.stringify(file)).digest("hex"), cover_url: file.cover_revision ? coverUrl(file.id, file.cover_revision) : null };
  }

  function fileDetails(workId) {
    const files = fileDetailRows.all(workId);
    const volumes = volumeRows.all(workId);
    // Uploads add blank associations before Work Info saves their details.
    const annotated = files.filter(file => file.bibliography !== "{}" || file.edition || file.part_index || file.volume_id || file.page_start !== 1 || file.page_end !== null || file.page_one_marked != null)
      .map(({ id, edition, volume_id, page_start, page_end, bibliography, part_index, page_one_marked }) => [id, edition, volume_id, page_start, page_end, bibliography, part_index, ...(page_one_marked == null ? [] : [page_one_marked])]);
    const version = annotated.length || volumes.length
      ? createHash("sha256").update(JSON.stringify([volumes, annotated])).digest("hex")
      : null;
    return { files: files.map(serializeFile), version };
  }

  function coverUrl(id, revision) {
    return `/api/work-file-covers/${id}/${revision}`;
  }

  function filePresentation(workId) {
    const files = new Map();
    for (const file of fileDetailRows.all(workId)) {
      if (!files.has(file.filename) && fileStat(file.filename)) {
        const hasPageRange = file.page_start !== 1 || file.page_end !== null;
        files.set(file.filename, {
          ...(hasPageRange ? { page_one: file.page_start } : {}),
          ...(file.edition ? { edition: file.edition } : {}),
          ...(file.cover_revision ? { cover_url: coverUrl(file.id, file.cover_revision) } : {}),
        });
      }
    }
    return Object.fromEntries([...files].filter(([, info]) => Object.keys(info).length));
  }

  const changeFileCover = db.transaction((workId, id, expectedRevision, cover) => {
    const source = coverSource.get(workId, id);
    if (!source) return { status: 404 };
    if (expectedRevision !== source.revision) return { status: 409 };
    if (!cover) {
      deleteCover.run(id);
      return { status: 200, revision: null, url: null };
    }
    const { page, contentType, image } = cover;
    if (page !== null && (!Number.isSafeInteger(page) || page < 1)) return { status: 400 };
    const revision = createHash("sha256").update(contentType).update(String(page)).update(image).digest("hex");
    saveCover.run(id, revision, contentType, image, page);
    return { status: 200, revision, url: coverUrl(id, revision) };
  });

  const saveFileDetails = db.transaction((workId, expectedVersion, files) => {
    if (!workExists.get(workId)) return 404;
    const current = fileDetails(workId);
    if (expectedVersion !== current.version) return 409;
    const fileIds = new Set(current.files.map(file => file.id));
    if (files.some(({ id }) => !fileIds.has(id))) return 409;

    for (const { id, edition, page_start, page_end, volume_index, part_index, page_one_marked, ...metadata } of files) {
      const previous = current.files.find(file => file.id === id);
      if (["title", "authors", "translators", "editors", "introduction", "publisher"].some(key => key in metadata)) {
        const publisher = metadata.publisher === undefined ? previous.publisher : rememberPublisher(db, metadata.publisher);
        const bibliography = fileBibliography({ ...previous, ...metadata, publisher });
        db.prepare("UPDATE hosted_work_files SET bibliography = ? WHERE id = ? AND work_id = ?").run(JSON.stringify(bibliography), id, workId);
      }
      const marked = page_one_marked === undefined ? (page_start === previous.page_start ? previous.page_one_marked : 1) : page_one_marked;
      updateFileDetails.run(edition, part_index === undefined ? previous.part_index : part_index, page_start, page_end, marked, id, workId);
      if (volume_index === null) {
        unassignVolume.run(id, workId);
      } else {
        const volume = findVolume.get(workId, volume_index) ?? insertVolume.get(workId, volume_index, `Volume ${volume_index}`);
        assignVolume.run(id, workId, volume.id);
      }
    }
    if (files.length) evictWorkPreviews.run(workId);
    return 200;
  });

  function sourcesForPage(workId, page, filename = null) {
    const sources = new Map();
    for (const link of linksForWork.all({ workId, filename, page })) {
      const { file_id, filename, association_id, page_start, page_end } = link;
      const membership = [association_id, page_start, page_end];
      const previous = sources.get(file_id);
      if (previous) {
        previous.membership.push(membership);
        continue;
      }
      const stat = fileStat(filename);
      if (!stat) continue;
      sources.set(file_id, {
        file: path.join(directory, filename), size: stat.size, membership: [membership],
        physicalVersion: [file_id, filename, stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs],
      });
    }
    return [...sources.values()];
  }

  function versionForWork(workId, filename) {
    const [source] = sourcesForPage(workId, null, filename);
    return source ? createHash("sha256").update(JSON.stringify([source.physicalVersion, source.membership])).digest("hex") : null;
  }

  // The editor's optimistic version includes membership and page ranges.
  // A PDF.js document must instead be identified by its physical file witness.
  function documentVersionsForWork(workId) {
    return Object.fromEntries(sourcesForPage(workId, null).map(source => [
      source.physicalVersion[1], createHash("sha256").update(JSON.stringify(source.physicalVersion)).digest("hex"),
    ]));
  }

  // ctime changes when the temporary hard link is removed after publication.
  function uploadPhysicalWitness(filename) {
    const stat = fileStat(filename);
    return stat ? physicalWitness(stat) : null;
  }
  const physicalWitness = stat => JSON.stringify([stat.dev, stat.ino, stat.size, stat.mtimeMs]);
  const readUploadReceipt = db.prepare("SELECT * FROM hosted_upload_receipts WHERE user_id = ? AND request_id = ?");
  const readUploadIntent = db.prepare("SELECT * FROM hosted_upload_intents WHERE user_id = ? AND request_id = ?");
  const forgetUploadIntent = db.prepare("DELETE FROM hosted_upload_intents WHERE user_id = ? AND request_id = ?");
  const writeUploadIntent = db.prepare(`INSERT INTO hosted_upload_intents (user_id, request_id, request_hash, work_id, filename, physical_witness)
    VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(user_id, request_id) DO UPDATE SET physical_witness = excluded.physical_witness`);
  const writeUploadReceipt = db.prepare(`INSERT INTO hosted_upload_receipts
    (user_id, request_id, request_hash, association_id, association_witness, physical_witness) VALUES (?, ?, ?, ?, ?, ?)`);
  const prepareUploadIntent = db.transaction((workId, filename, staged, { userId, requestId, requestHash }) => {
    if (readUploadReceipt.get(userId, requestId)) return true;
    const previous = readUploadIntent.get(userId, requestId);
    if (previous && (previous.request_hash !== requestHash || previous.filename !== filename)) return false;
    // A file already at the final path can only be adopted with the earlier staged inode.
    if (previous && uploadPhysicalWitness(filename)) return true;
    writeUploadIntent.run(userId, requestId, requestHash, workId, filename, physicalWitness(fs.lstatSync(staged)));
    return true;
  });

  const registerUpload = db.transaction((workId, filename, staged, { userId, requestId, requestHash }) => {
    if (!workExists.get(workId)) return { status: 404 };
    const previous = readUploadReceipt.get(userId, requestId);
    if (previous) {
      if (previous.request_hash !== requestHash ||
          associationWitness(workId, previous.association_id) !== previous.association_witness ||
          uploadPhysicalWitness(filename) !== previous.physical_witness) return { status: 409, receiptConflict: true };
      return { status: 200, associationId: previous.association_id, replayed: true };
    }
    if (findFile.get(filename)) return { status: 409 };
    const intent = readUploadIntent.get(userId, requestId);
    const published = uploadPhysicalWitness(filename);
    if (published) {
      if (intent?.physical_witness !== published) return { status: 409 };
    } else {
      if (!staged || intent?.physical_witness !== physicalWitness(fs.lstatSync(staged))) return { status: 503 };
      fs.linkSync(staged, path.join(directory, filename));
    }
    const { id: associationId } = attachFile.get(workId, insertFile.get(filename).id);
    evictWorkPreviews.run(workId);
    writeUploadReceipt.run(userId, requestId, requestHash, associationId,
      associationWitness(workId, associationId), uploadPhysicalWitness(filename));
    forgetUploadIntent.run(userId, requestId);
    return { status: 200, associationId };
  });

  function publishUpload(workId, filename, staged, receipt) {
    try {
      if (!prepareUploadIntent.immediate(workId, filename, staged, receipt)) return { status: 409, intentConflict: true };
      const result = registerUpload.immediate(workId, filename, staged, receipt);
      if (result.status === 404 || result.status === 409) forgetUploadIntent.run(receipt.userId, receipt.requestId);
      if (result.status === 200) present.add(filename);
      return result;
    } catch (error) {
      if (error.code === "EEXIST") return { status: 409 };
      const target = path.join(directory, filename);
      const from = fs.lstatSync(staged);
      const to = fileStat(filename);
      // Roll back only the name we linked, in case the file was replaced externally.
      if (to?.dev === from.dev && to.ino === from.ino) fs.unlinkSync(target);
      throw error;
    }
  }

  const detachFromWork = db.transaction((workId, filename, expectedVersion) => {
    const links = linksForWork.all({ workId, filename, page: null });
    if (!links.length) return 404;
    const version = versionForWork(workId, filename);
    if (links.length !== 1 || !version || expectedVersion !== version) return 409;
    detachFile.run(links[0].association_id);
    evictWorkPreviews.run(workId);
    return 200;
  });

  function recoverPublishedUpload(userId, requestId, isWorkAvailable) {
    const intent = readUploadIntent.get(userId, requestId);
    if (!intent?.work_id || uploadPhysicalWitness(intent.filename) !== intent.physical_witness) return false;
    const wasAvailable = isWorkAvailable(intent.work_id);
    const result = registerUpload.immediate(intent.work_id, intent.filename, null, { userId, requestId, requestHash: intent.request_hash });
    if (result.status !== 200) return false;
    present.add(intent.filename);
    return { workId: intent.work_id, wasAvailable };
  }

  function associationWitness(workId, id) {
    const row = fileDetailRows.all(workId).find(file => file.id === id);
    return row ? createHash("sha256").update(JSON.stringify(row)).digest("hex") : null;
  }

  const detachAssociation = db.transaction((workId, id, expectedWitness, expectedVersion, expectedDetailsVersion) => {
    if (expectedDetailsVersion !== undefined && fileDetails(workId).version !== expectedDetailsVersion) return 409;
    const link = linksForWork.all({ workId, filename: null, page: null }).find(row => row.association_id === id);
    if (!link) return 404;
    if (associationWitness(workId, id) !== expectedWitness || versionForWork(workId, link.filename) !== expectedVersion) return 409;
    detachFile.run(id);
    evictWorkPreviews.run(workId);
    return 200;
  });

  // Link the new name without overwriting an existing directory entry. Only
  // publish that name after the database commits; retain the old name until then.
  function renameFile(workId, id, filename, expectedWitness, expectedVersion, expectedDetailsVersion) {
    let created = null;
    let original = null;
    const mutation = db.transaction(() => {
      if (expectedDetailsVersion !== undefined && fileDetails(workId).version !== expectedDetailsVersion) return 409;
      const link = linksForWork.all({ workId, filename: null, page: null }).find(row => row.association_id === id);
      if (!link) return 404;
      if (associationWitness(workId, id) !== expectedWitness || !expectedVersion || versionForWork(workId, link.filename) !== expectedVersion) return 409;
      if (filename === link.filename) return 200;
      if (findFile.get(filename)) return 409;
      original = { filename: link.filename, stat: fileStat(link.filename) };
      if (!original.stat) return 409;
      fs.linkSync(path.join(directory, link.filename), path.join(directory, filename));
      created = filename;
      const linked = fileStat(filename);
      if (!linked || linked.dev !== original.stat.dev || linked.ino !== original.stat.ino) throw new Error("PDF changed during rename.");
      // Every Work referencing the physical file must follow its new name.
      const owners = db.prepare("SELECT DISTINCT work_id FROM hosted_work_files WHERE file_id = ?").all(link.file_id);
      db.prepare("UPDATE hosted_pdf_files SET filename = ? WHERE id = ?").run(filename, link.file_id);
      for (const { work_id } of owners) {
        db.prepare("UPDATE works SET cover_pdf_file = ? WHERE id = ? AND cover_pdf_file = ?").run(filename, work_id, link.filename);
        db.prepare("UPDATE work_quotes SET source_pdf = ? WHERE work_id = ? AND source_pdf = ?").run(filename, work_id, link.filename);
        db.prepare("UPDATE work_conversations SET source_pdf = ? WHERE work_id = ? AND source_pdf = ?").run(filename, work_id, link.filename);
        evictWorkPreviews.run(work_id);
      }
      return 200;
    });
    const unlinkOwned = name => {
      const stat = fileStat(name);
      if (stat && original?.stat && stat.dev === original.stat.dev && stat.ino === original.stat.ino) fs.unlinkSync(path.join(directory, name));
    };
    let status;
    try { status = mutation.immediate(); }
    catch (error) {
      if (created) { try { unlinkOwned(created); } catch (cleanup) { console.error("Failed to clean up unpublished PDF rename:", cleanup); } }
      if (error.code === "EEXIST") return 409;
      throw error;
    }
    if (created && status === 200) {
      present.delete(original.filename); present.add(filename);
      // If unlink fails the old name is unregistered, not a second published PDF.
      try { unlinkOwned(original.filename); } catch (error) { console.error("Failed to remove former PDF name:", error); }
    }
    return status;
  }

  return {
    associationWitness, renameFile, detachAssociation: (...args) => detachAssociation.immediate(...args),
    directory, refresh, namesForWork, volumes, associationsForWork, fileDetails, filePresentation, sourcesForPage, versionForWork, documentVersionsForWork, publishUpload, recoverPublishedUpload,
    saveFileDetails: (...args) => saveFileDetails.immediate(...args),
    changeFileCover: (...args) => changeFileCover.immediate(...args), getFileCover: (...args) => getFileCover.get(...args),
    detach: (...args) => detachFromWork.immediate(...args),
    isPublished: (filename) => isHostedPdfFilename(filename) && Boolean(published.get(filename) && fileStat(filename)),
  };
}

module.exports = { createHostedPdfFiles, isHostedPdfFilename };
