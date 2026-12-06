const express = require("express");
const { createHash, randomBytes } = require("node:crypto");
const { Readable } = require("node:stream");
const { pipeline } = require("node:stream/promises");
const { authenticateToken } = require("../middleware/auth");
const { jsonError } = require("../utils/errorHelpers");
const { encryptSecret, decryptSecret } = require("../utils/secretBox");
const { relativeMediaPath, supportedMedia } = require("../utils/locationPaths");

const scope = "files.metadata.read files.content.read";
const api = "https://api.dropboxapi.com";
const content = "https://content.dropboxapi.com";
const hash = (value) => createHash("sha256").update(value).digest("hex");
const failure = (status, message) => Object.assign(new Error(message), { status });
const folderPath = (path) => path === "" || (typeof path === "string" && path.startsWith("/") && relativeMediaPath(path.slice(1)));

function dropboxConfig() {
  const { DROPBOX_APP_KEY, DROPBOX_APP_SECRET, DROPBOX_REDIRECT_URI, DROPBOX_TOKEN_ENCRYPTION_KEY } = process.env;
  const key = Buffer.from(DROPBOX_TOKEN_ENCRYPTION_KEY ?? "", "base64");
  if (!DROPBOX_APP_KEY || !DROPBOX_APP_SECRET || !DROPBOX_REDIRECT_URI || key.length !== 32) return null;
  try {
    const redirect = new URL(DROPBOX_REDIRECT_URI);
    const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(redirect.hostname);
    if ((redirect.protocol !== "https:" && !(loopback && redirect.protocol === "http:"))
      || redirect.username || redirect.password || redirect.search || redirect.hash) return null;
  } catch {
    return null;
  }
  return { client_id: DROPBOX_APP_KEY, client_secret: DROPBOX_APP_SECRET, redirect_uri: DROPBOX_REDIRECT_URI, key };
}

// NULL is the legacy single-folder format. An explicit empty array means no
// folders are selected. Keep the first folder mirrored for older clients.
function selectedFolders(connection) {
  if (!connection) return [];
  if (connection.selected_folders !== null && connection.selected_folders !== undefined) return JSON.parse(connection.selected_folders);
  return connection.source_id ? [{ id: connection.source_id, name: connection.folder_name, path: connection.folder_path, folderId: connection.folder_id }] : [];
}
function source(folder) {
  return { id: folder.id, kind: "dropbox-cloud", name: folder.name, address: folder.path || "/" };
}
function locationResponse(connection) {
  const sources = selectedFolders(connection).map(source);
  return { sources, source: sources[0] ?? null };
}

function createDropboxRouter({ db, fetchDropbox = fetch }) {
  const router = express.Router();
  router.use("/api/dropbox", authenticateToken, (_req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    next();
  });

  const get = db.prepare("SELECT * FROM dropbox_connections WHERE user_id = ?");
  const refreshes = new Map();
  const requireConfig = () => {
    const config = dropboxConfig();
    if (!config) throw failure(503, "Dropbox is not configured on this Plato server.");
    return config;
  };

  const endpoint = (handler) => async (req, res) => {
    try {
      await handler(req, res);
    } catch (error) {
      if (res.headersSent) return res.destroy();
      if (error.name === "TimeoutError") return jsonError(res, 504, "Dropbox took too long to respond.");
      if (error.status) return jsonError(res, error.status, error.message);
      console.error("Dropbox request failed:", req.method, req.path, error.code ?? error.name);
      jsonError(res, 502, "Couldn’t complete the Dropbox request.");
    }
  };

  async function token(config, fields) {
    const response = await fetchDropbox(api + "/oauth2/token", {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(20_000),
      body: new URLSearchParams({
        client_id: config.client_id, client_secret: config.client_secret, ...fields,
      }),
    });
    if (!response.ok) {
      if (response.status === 429) throw failure(429, "Dropbox is limiting requests. Try again shortly.");
      if (response.status >= 500) throw failure(502, "Dropbox is temporarily unavailable.");
      throw failure(409, "Reconnect your Dropbox account.");
    }
    const data = await response.json();
    if (typeof data.access_token !== "string" || !data.access_token || !Number.isFinite(data.expires_in)
        || data.expires_in <= 0) throw failure(502, "Dropbox returned an invalid access token.");
    return data;
  }

  async function accessToken(connection, config) {
    const id = connection.user_id;
    if (connection.expires_at > Date.now() + 60_000) {
      return decryptSecret(connection.access_token, config.key, id);
    }
    const key = connection.refresh_token;
    if (refreshes.has(key)) return refreshes.get(key);
    const refresh = (async () => {
      const data = await token(config, {
        grant_type: "refresh_token",
        refresh_token: decryptSecret(connection.refresh_token, config.key, id),
      });
      const result = db.prepare("UPDATE dropbox_connections SET access_token = ?, expires_at = ? WHERE user_id = ? AND refresh_token = ?")
        .run(encryptSecret(data.access_token, config.key, id), Date.now() + data.expires_in * 1000, id, connection.refresh_token);
      if (!result.changes) throw failure(409, "Dropbox connection changed. Refresh and try again.");
      return data.access_token;
    })();
    refreshes.set(key, refresh);
    try {
      return await refresh;
    } finally {
      refreshes.delete(key);
    }
  }

  async function post(connection, route, body) {
    const config = requireConfig();
    const bearer = await accessToken(connection, config);
    const response = await fetchDropbox(api + "/2/" + route, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(25_000),
      headers: { Authorization: "Bearer " + bearer, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    check(response);
    return response.json();
  }

  function check(response) {
    if (response.ok) return;
    if (response.status === 401) throw failure(409, "Reconnect your Dropbox account.");
    if (response.status === 429) throw failure(429, "Dropbox is limiting requests. Try again shortly.");
    if (response.status === 409 || response.status === 404) throw failure(404, "Dropbox couldn’t find this file or folder.");
    throw failure(502, "Dropbox couldn’t complete this request.");
  }

  const connectionFor = (id) => {
    const connection = get.get(id);
    if (!connection) throw failure(404, "Connect Dropbox first.");
    return connection;
  };

  router.get("/api/dropbox", (req, res) => {
    const connection = get.get(req.user.id);
    res.json({ configured: Boolean(dropboxConfig()), connected: Boolean(connection), ...locationResponse(connection) });
  });

  const saveAuthorization = db.transaction((stateHash, userId, now) => {
    db.prepare("DELETE FROM dropbox_oauth_requests WHERE expires_at <= ? OR user_id = ?").run(now, userId);
    db.prepare("INSERT INTO dropbox_oauth_requests (state_hash, user_id, expires_at) VALUES (?, ?, ?)")
      .run(stateHash, userId, now + 15 * 60_000);
  });

  router.post("/api/dropbox/connect", endpoint((req, res) => {
    const config = requireConfig();
    const origin = req.get("Origin");
    const callbackOrigin = new URL(config.redirect_uri).origin;
    if (origin && origin !== callbackOrigin) {
      return jsonError(res, 409, "Dropbox is set to return to " + callbackOrigin +
        ". Open Plato there, or register this site's /auth/dropbox URL and use it for DROPBOX_REDIRECT_URI.");
    }
    const state = randomBytes(32).toString("base64url");
    saveAuthorization(hash(state), req.user.id, Date.now());
    const authorize = new URL("https://www.dropbox.com/oauth2/authorize");
    authorize.search = new URLSearchParams({
      client_id: config.client_id, redirect_uri: config.redirect_uri,
      response_type: "code", state, token_access_type: "offline", scope,
    }).toString();
    res.json({ url: authorize.href });
  }));

  router.post("/api/dropbox/finish", endpoint(async (req, res) => {
    const config = requireConfig();
    const { state, code } = req.body ?? {};
    if (typeof state !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(state)
        || typeof code !== "string" || !code || code.length > 2048) {
      return jsonError(res, 400, "This Dropbox authorization is invalid.");
    }
    const id = req.user.id;
    const pending = db.prepare("DELETE FROM dropbox_oauth_requests WHERE state_hash = ? AND user_id = ? AND expires_at > ? RETURNING state_hash")
      .get(hash(state), id, Date.now());
    if (!pending) return jsonError(res, 400, "This Dropbox authorization expired or belongs to a different Plato account.");
    const data = await token(config, {
      grant_type: "authorization_code", code, redirect_uri: config.redirect_uri,
    });
    if (typeof data.refresh_token !== "string" || !data.refresh_token || typeof data.account_id !== "string"
        || !data.account_id || (typeof data.scope === "string" && !scope.split(" ").every((permission) => data.scope.split(" ").includes(permission)))) {
      return jsonError(res, 502, "Dropbox did not grant offline, read-only file access.");
    }
    db.prepare(`INSERT INTO dropbox_connections (user_id, account_id, refresh_token, access_token, expires_at)
      VALUES (?, ?, ?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET
      selected_folders = CASE WHEN account_id = excluded.account_id THEN selected_folders END,
      folder_path = CASE WHEN account_id = excluded.account_id THEN folder_path END,
      folder_name = CASE WHEN account_id = excluded.account_id THEN folder_name END,
      folder_id = CASE WHEN account_id = excluded.account_id THEN folder_id END,
      source_id = CASE WHEN account_id = excluded.account_id THEN source_id END,
      account_id = excluded.account_id, refresh_token = excluded.refresh_token,
      access_token = excluded.access_token, expires_at = excluded.expires_at`)
      .run(id, data.account_id, encryptSecret(data.refresh_token, config.key, id), encryptSecret(data.access_token, config.key, id),
        Date.now() + data.expires_in * 1000);
    res.json({ success: true });
  }));

  router.get("/api/dropbox/folders", endpoint(async (req, res) => {
    const path = req.query.path ?? "";
    const cursor = req.query.cursor;
    const recursive = req.query.recursive === "1";
    if (!folderPath(path) || (cursor !== undefined && (typeof cursor !== "string" || cursor.length > 4096))) {
      return jsonError(res, 400, "Invalid Dropbox folder.");
    }
    const connection = connectionFor(req.user.id);
    const reply = cursor
      ? await post(connection, "files/list_folder/continue", { cursor })
      : await post(connection, "files/list_folder", { path, recursive, limit: recursive ? 500 : 200 });
    res.json({
      folders: reply.entries.filter((entry) => entry[".tag"] === "folder" && folderPath(entry.path_display))
        .map((entry) => ({ name: entry.name, path: entry.path_display })),
      cursor: reply.has_more ? reply.cursor : null,
    });
  }));

  function saveFolders(connection, folders) {
    const first = folders[0];
    const updated = db.prepare(`UPDATE dropbox_connections SET folder_path = ?, folder_name = ?, folder_id = ?, source_id = ?, selected_folders = ?
      WHERE user_id = ? AND refresh_token = ? AND selected_folders IS ? AND source_id IS ?`).run(
      first?.path ?? null, first?.name ?? null, first?.folderId ?? null, first?.id ?? null, JSON.stringify(folders),
      connection.user_id, connection.refresh_token, connection.selected_folders ?? null, connection.source_id ?? null,
    );
    if (!updated.changes) throw failure(409, "Dropbox selection changed. Refresh and try again.");
    return locationResponse(get.get(connection.user_id));
  }

  router.put("/api/dropbox/folder", endpoint(async (req, res) => {
    const paths = req.body?.paths ?? [req.body?.path];
    if (!Array.isArray(paths) || paths.length > 20 || paths.some(path => !folderPath(path))) {
      return jsonError(res, 400, "Select up to 20 Dropbox folders.");
    }
    const unique = [...new Set(paths.map(path => path.toLowerCase()))];
    if (unique.length !== paths.length || unique.some((path, i) => unique.some((other, j) => i !== j && other.startsWith(path + "/")))) {
      return jsonError(res, 400, "Choose non-overlapping folders. A folder already includes its subfolders.");
    }
    const connection = connectionFor(req.user.id);
    const currentIds = selectedFolders(connection).map(folder => folder.id);
    const expected = req.body?.expectedSourceIds;
    if ((expected !== undefined && (!Array.isArray(expected) || JSON.stringify(expected) !== JSON.stringify(currentIds))) ||
        (req.body?.paths === undefined && currentIds.length > 1)) {
      return jsonError(res, 409, "Dropbox selection changed. Reopen Folders and try again.");
    }
    const folders = [];
    // Bound metadata admission instead of issuing twenty simultaneous requests.
    for (let i = 0; i < paths.length; i += 4) {
      const batch = await Promise.all(paths.slice(i, i + 4).map(async path => {
        const folder = path === "" ? { id: "root", name: "Dropbox", path_display: "" }
          : await post(connection, "files/get_metadata", { path });
        if (path && folder[".tag"] !== "folder") throw failure(400, "Select a Dropbox folder.");
        if (!folderPath(folder.path_display) || typeof folder.id !== "string" || typeof folder.name !== "string") {
          throw failure(502, "Dropbox returned an invalid folder.");
        }
        return { id: "dbx-" + hash(connection.account_id + "\0" + folder.id).slice(0, 40), name: folder.name, path: folder.path_display, folderId: folder.id };
      }));
      folders.push(...batch);
    }
    const canonical = folders.map(folder => folder.path.toLowerCase());
    if (new Set(folders.map(folder => folder.id)).size !== folders.length || canonical.some((path, i) => canonical.some((other, j) => i !== j && other.startsWith(path + "/")))) {
      return jsonError(res, 400, "Choose non-overlapping folders.");
    }
    res.json(saveFolders(connection, folders));
  }));

  router.delete("/api/dropbox/folder", endpoint((req, res) => {
    const connection = connectionFor(req.user.id);
    const id = req.query.sourceId;
    const folders = selectedFolders(connection);
    if (id === undefined && folders.length > 1) return jsonError(res, 409, "Choose which Dropbox folder to remove.");
    if (id !== undefined && !folders.some(folder => folder.id === id)) return jsonError(res, 404, "Dropbox folder not found.");
    res.json({ success: true, ...saveFolders(connection, id === undefined ? [] : folders.filter(folder => folder.id !== id)) });
  }));

  router.get("/api/dropbox/items", endpoint(async (req, res) => {
    const connection = connectionFor(req.user.id);
    const { sourceId, cursor } = req.query;
    const folder = selectedFolders(connection).find(folder => folder.id === sourceId);
    if (!folder) return jsonError(res, 404, "Dropbox folder not found.");
    if (cursor !== undefined && (typeof cursor !== "string" || cursor.length > 4096)) {
      return jsonError(res, 400, "Invalid Dropbox cursor.");
    }
    const reply = cursor
      ? await post(connection, "files/list_folder/continue", { cursor })
      : await post(connection, "files/list_folder", { path: folder.path, recursive: true, limit: 500 });
    const current = get.get(req.user.id);
    if (!current || current.account_id !== connection.account_id || !selectedFolders(current).some(selected => selected.id === folder.id && selected.path === folder.path)) {
      return jsonError(res, 409, "Dropbox Location changed. Refresh and try again.");
    }
    const prefix = folder.path + "/";
    const files = reply.entries
      .filter((entry) => entry[".tag"] === "file" && typeof entry.path_display === "string"
        && entry.path_display.toLowerCase().startsWith(prefix.toLowerCase()))
      .map((entry) => ({ path: entry.path_display.slice(prefix.length), id: entry.id, rev: entry.rev }))
      .filter((entry) => relativeMediaPath(entry.path));
    res.json({ paths: files.map(({ path }) => path), files, cursor: reply.has_more ? reply.cursor : null });
  }));

  router.get("/api/dropbox/file", endpoint(async (req, res) => {
    const connection = connectionFor(req.user.id);
    const { sourceId, path, rev, fileId, size } = req.query;
    const thumbnail = size === "thumbnail";
    const folder = selectedFolders(connection).find(folder => folder.id === sourceId);
    if (!folder || !relativeMediaPath(path)) {
      return jsonError(res, 404, "Dropbox file not found.");
    }
    if ((rev !== undefined && (typeof rev !== "string" || !rev || rev.length > 128)) ||
        (fileId !== undefined && (typeof fileId !== "string" || !fileId || fileId.length > 256))) {
      return jsonError(res, 400, "Invalid Dropbox revision.");
    }
    if (!supportedMedia(path) || (thumbnail && !/\.(?:jpe?g|png|tiff?|gif|webp|bmp)$/i.test(path))) {
      return jsonError(res, 415, "This file is not a supported book or photo.");
    }
    const config = requireConfig();
    const abort = new AbortController();
    res.once("close", () => abort.abort());
    const bearer = await accessToken(connection, config);
    if (res.destroyed || abort.signal.aborted) return;
    const stillSelected = () => {
      const current = get.get(req.user.id);
      return current && current.account_id === connection.account_id && selectedFolders(current).some(selected => selected.id === folder.id && selected.path === folder.path);
    };
    if (!stillSelected()) {
      return jsonError(res, 409, "Dropbox Location changed. Refresh and try again.");
    }
    const filePath = folder.path + "/" + path;
    const args = JSON.stringify(thumbnail ? {
      resource: { ".tag": "path", path: filePath },
      format: { ".tag": "webp" },
      size: { ".tag": "w480h320" },
      mode: { ".tag": "bestfit" },
      preserve_transparency: true,
    } : { path: filePath })
      .replace(/[\u007f-\uffff]/g, (character) => "\\u" + character.charCodeAt(0).toString(16).padStart(4, "0"));
    const response = await fetchDropbox(content + (thumbnail ? "/2/files/get_thumbnail_v2" : "/2/files/download"), {
      method: "POST", redirect: "error",
      signal: AbortSignal.any([abort.signal, AbortSignal.timeout(thumbnail ? 20_000 : 120_000)]),
      headers: { Authorization: "Bearer " + bearer, "Dropbox-API-Arg": args },
    });
    if (!response.ok) {
      if (thumbnail && response.status === 409) {
        const payload = await response.json().catch(() => undefined);
        if (["unsupported_extension", "unsupported_image", "conversion_error"].includes(payload?.error?.[".tag"])) {
          return jsonError(res, 422, "No Dropbox thumbnail is available.");
        }
      } else {
        await response.body?.cancel();
      }
      check(response);
    }
    if (!stillSelected() || abort.signal.aborted) {
      await response.body?.cancel();
      if (!abort.signal.aborted) return jsonError(res, 409, "Dropbox Location changed. Refresh and try again.");
      return;
    }
    if (rev !== undefined || fileId !== undefined) {
      let metadata;
      try {
        const result = JSON.parse(response.headers.get("Dropbox-API-Result") || "null");
        metadata = thumbnail ? result?.file_metadata : result;
      } catch { /* No trustworthy revision. */ }
      if ((rev !== undefined && metadata?.rev !== rev) || (fileId !== undefined && metadata?.id !== fileId)) {
        await response.body?.cancel();
        return jsonError(res, 409, "Dropbox file changed. Refresh its Location.");
      }
    }
    res.set("X-Content-Type-Options", "nosniff").type(thumbnail ? "image/webp" : "application/octet-stream");
    await pipeline(Readable.fromWeb(response.body), res);
  }));

  router.delete("/api/dropbox", endpoint(async (req, res) => {
    const connection = get.get(req.user.id);
    if (!connection) return res.json({ success: true });
    let revoke = null;
    const config = dropboxConfig();
    if (config) {
      try {
        const bearer = await accessToken(connection, config);
        revoke = await fetchDropbox(api + "/2/auth/token/revoke", {
          method: "POST", redirect: "error", signal: AbortSignal.timeout(15_000),
          headers: { Authorization: "Bearer " + bearer },
        });
      } catch {
        // Local disconnect can still remove the encrypted credentials.
      }
    }
    db.prepare("DELETE FROM dropbox_connections WHERE user_id = ? AND refresh_token = ?")
      .run(req.user.id, connection.refresh_token);
    db.prepare("DELETE FROM dropbox_oauth_requests WHERE user_id = ?").run(req.user.id);
    res.json({ success: true, revoked: revoke?.ok === true });
  }));

  return router;
}

module.exports = { createDropboxRouter };
