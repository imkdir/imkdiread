require("dotenv").config();
const express = require("express");
const cors = require("cors");
const path = require("path");
const Database = require("better-sqlite3");

const { createAccountAuthority } = require("./app/services/accountAuthority");
const { createAuthorization } = require("./app/middleware/auth");
const { createSignupBudget } = require("./app/middleware/signupBudget");
const { publicImageVariants } = require("./app/middleware/publicImages");
const { createWorkService } = require("./app/services/workService");
const { createWorkArtworkStore } = require("./app/services/workArtworkStore");
const { createInboxService } = require("./app/services/inboxService");
const { createAuthRouter } = require("./app/routes/auth");
const { createTagsRouter } = require("./app/routes/tags");
const { createAuthorsRouter } = require("./app/routes/authors");
const { createWorksRouter } = require("./app/routes/works");
const { createDictionariesRouter } = require("./app/routes/dictionaries");
const { resolveDictionaryRoot } = require("./app/services/dictionaryLibrary");
const { createInboxRouter } = require("./app/routes/inbox");
const { createDropboxRouter } = require("./app/routes/dropbox");
const { createPersonalCatalogueRouter } = require("./app/routes/personalCatalogue");
const { createProfileRouter } = require("./app/routes/profile");
const { createWorkShareRouter } = require("./app/routes/workShare");
const { createQuoteShareRouter } = require("./app/routes/quoteShare");
const { createPalaceSearchRouter } = require("./app/routes/palaceSearch");
const { createScreensaverRouter } = require("./app/routes/screensavers");
const { createBookMetadataLookup, createAuthorMetadataLookup } = require("./app/services/bookMetadata");
const { jsonError } = require("./app/utils/errorHelpers");
const { assertDatabaseSchema } = require("./app/utils/databaseSchema");
const { resolveMediaDir } = require("./app/utils/paths");
const { seedDevelopmentAdmin } = require("./app/utils/developmentAdmin");

function createApp(options = {}) {
  const app = express();
  const mediaDir = resolveMediaDir(options.mediaDir);
  const defaultDbPath = path.join(__dirname, "db", "database.sqlite");
  const dbPath = options.dbPath || process.env.DB_PATH || defaultDbPath;

  const db = new Database(dbPath, { fileMustExist: true });
  db.pragma("foreign_keys = ON");
  try { assertDatabaseSchema(db); }
  catch (error) { db.close(); throw error; }
  const artworkStore = createWorkArtworkStore(db, mediaDir);
  if (options.development) seedDevelopmentAdmin(db);

  const accountAuthority = createAccountAuthority({ db });
  const authorization = createAuthorization({ accountAuthority });

  // In development Vite serves media and API paths on the browser's origin.
  // Advertising the backend listener would point LAN clients at their own loopback.
  const BACKEND_URL = options.backendUrl ?? (options.development ? "" : process.env.BACKEND_URL ?? "");
  const workService = createWorkService({ db, BACKEND_URL, mediaDir });
  const inboxService = createInboxService({ db, workService });
  const bookLookup = createBookMetadataLookup(options.fetchMetadata ? { fetchBook: options.fetchMetadata } : undefined);
  const authorLookup = createAuthorMetadataLookup(options.fetchMetadata ? { fetchAuthor: options.fetchMetadata } : undefined);

  app.use(cors({ exposedHeaders: ["Accept-Ranges", "Content-Range", "Content-Encoding", "X-Plato-Preview-Kind", "X-Plato-Preview-Style"] }));
  app.get("/files/:filename", (req, res, next) => {
    const { filename } = req.params;
    if (!workService.hostedPdfs.isPublished(filename)) return res.status(404).end();
    res.sendFile(filename, { root: workService.hostedPdfs.directory }, (error) => {
      if (res.destroyed || req.aborted || error?.code === "ECONNABORTED" || error?.code === "EPIPE") return;
      if (error?.status === 404 && !res.headersSent) res.status(404).end();
      else if (error) next(error);
    });
  });
  const imagesDir = path.join(mediaDir, "imgs");
  app.use("/imgs", publicImageVariants(imagesDir), express.static(imagesDir));
  // Bookmark exports can contain hundreds of entries for a single work.
  app.use("/api/works/:id/vocabularies/import", express.json({ limit: "4mb" }));
  app.post("/api/works/:id/vocabularies", express.json({ limit: "512kb" }));
  app.use("/api/works/:id/quotes/import", express.json({ limit: "6mb" }));
  app.use("/api/works/:id/conversations/chat", express.json({ limit: "4mb" }));
  app.post("/api/auth/register", createSignupBudget(), express.json({ limit: "3mb" }));
  app.use("/api/personal-catalogue/discover", express.json({ limit: "256kb" }));
  app.use("/api/works/:workId/book-leaves", express.json({ limit: "512kb" }));
  app.use(express.json());

  app.get("/api/health", (_req, res) => {
    res.json({
      ok: true,
      status: "healthy",
      uptime: process.uptime(),
      timestamp: new Date().toISOString(),
    });
  });

  app.use(createPalaceSearchRouter({
    authorization, db, openQueryCache: filename => new Database(filename, { timeout: 100, fileMustExist: true }),
  }));
  app.use(createQuoteShareRouter({
    authorization, db, hostedPdfs: workService.hostedPdfs, development: options.development,
    origin: options.shareOrigin ?? process.env.PLATO_SHARE_ORIGIN ?? (options.development ? "http://127.0.0.1:5173" : ""),
    secret: process.env.PLATO_SHARE_SECRET || process.env.JWT_SECRET,
    frontendIndex: options.frontendIndex || path.join(__dirname, "../frontend/dist/index.html"),
  }));
  app.use(createWorkShareRouter({ authorization, db,
    origin: options.shareOrigin ?? process.env.PLATO_SHARE_ORIGIN ?? (options.development ? "http://127.0.0.1:5173" : ""),
    frontendIndex: options.frontendIndex || path.join(__dirname, "../frontend/dist/index.html"),
  }));
  app.use(createAuthRouter({ db }));
  app.use(createTagsRouter({ authorization, db, workService }));
  app.use(createAuthorsRouter({ authorization, db, workService, authorLookup, mediaDir }));
  app.use(createWorksRouter({ authorization, db, workService, inboxService, mediaDir, artworkStore }));
  app.use(createDictionariesRouter({
    authorization, root: options.dictionaryRoot ?? resolveDictionaryRoot(dbPath, defaultDbPath),
  }));
  app.use(createInboxRouter({ authorization, inboxService }));
  app.use(createProfileRouter({ authorization, db, workService, mediaDir }));
  app.use(createPersonalCatalogueRouter({ authorization, db, workService, lookup: bookLookup }));
  app.use(createDropboxRouter({ authorization, db }));
  app.use(createScreensaverRouter({ authorization, backendUrl: BACKEND_URL, db, mediaDir }));

  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    if (err?.type === "entity.parse.failed") {
      return jsonError(res, 400, "Invalid JSON payload.");
    }
    if (err?.type === "entity.too.large") {
      if (/^\/api\/works\/[^/]+\/conversations\/chat\/?$/.test(req.path)) {
        return jsonError(res, 413, "This message is larger than 4 MB. Split the pasted text across messages.");
      }
      return jsonError(res, 413, "JSON file is too large.");
    }
    console.error("Unhandled API error:", err);
    return jsonError(res, 500, "Internal server error.");
  });

  return { app, db };
}

function startServer(options = {}) {
  const { app } = createApp(options);
  const port = options.port || process.env.PORT || 3001;
  const host = options.development ? "127.0.0.1" : undefined;
  const server = app.listen(port, host, () => {
    console.log(`Server is running on http://localhost:${port}`);
  });
  return { app, server };
}

module.exports = { createApp, startServer };

if (require.main === module) {
  startServer();
}
