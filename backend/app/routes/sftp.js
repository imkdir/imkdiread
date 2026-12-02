const express = require("express");
const { Client } = require("ssh2");
const { createHash, randomUUID, timingSafeEqual } = require("node:crypto");
const { posix } = require("node:path");
const { pipeline } = require("node:stream/promises");
const { authenticateToken } = require("../middleware/auth");
const { jsonError } = require("../utils/errorHelpers");
const { encryptSecret, decryptSecret } = require("../utils/secretBox");
const { relativeMediaPath, supportedMedia } = require("../utils/locationPaths");

const base = "/api/sftp";
const failure = (status, message) => Object.assign(new Error(message), { status });
const inside = (root, path) => path.startsWith("/") && (root === "/" || path === root || path.startsWith(root + "/"));
const configId = /^[a-z0-9_-]{1,64}$/i;

function configuration() {
  const key = Buffer.from(process.env.PLATO_SFTP_ENCRYPTION_KEY ?? "", "base64");
  const servers = new Map();
  if (key.length !== 32) return { key, servers };

  let entries;
  try { entries = JSON.parse(process.env.PLATO_SFTP_SERVERS ?? "[]"); }
  catch { return { key, servers }; }

  for (const entry of Array.isArray(entries) ? entries : []) {
    const { id, label, host, port = 22, fingerprint, root = "." } = entry ?? {};
    if (typeof id !== "string" || !configId.test(id) || servers.has(id) ||
        typeof host !== "string" || !/^[a-z0-9_.:-]+$/i.test(host) ||
        !Number.isInteger(port) || port < 1 || port > 65535 ||
        typeof fingerprint !== "string" || !/^SHA256:[A-Za-z0-9+/]{43}=?$/.test(fingerprint) ||
        typeof root !== "string" || (root !== "." && !root.startsWith("/"))) continue;
    const digest = Buffer.from(fingerprint.slice(7), "base64");
    if (digest.length !== 32) continue;
    const identity = createHash("sha256").update(JSON.stringify([host, port, digest.toString("hex"), root])).digest("hex");
    servers.set(id, { id, label: typeof label === "string" && label.trim() ? label.trim() : id,
      host, port, root, digest, identity });
  }
  return { key, servers };
}

function credentials(input) {
  const { username, password = "", privateKey = "", passphrase = "" } = input ?? {};
  if (typeof username !== "string" || !username.trim() || username.length > 128 ||
      typeof password !== "string" || password.length > 4096 ||
      typeof privateKey !== "string" || privateKey.length > 30_000 ||
      typeof passphrase !== "string" || passphrase.length > 4096 ||
      Boolean(password) === Boolean(privateKey.trim()) || (!privateKey && passphrase)) {
    throw failure(400, "Enter an SFTP username and either a password or a private key.");
  }
  return privateKey.trim() ? { username: username.trim(), privateKey: privateKey.trim() + "\n", passphrase } :
    { username: username.trim(), password };
}

function call(sftp, method, target) {
  return new Promise((resolve, reject) => {
    sftp[method](target, (error, value) => error ? reject(error) : resolve(value));
  });
}

async function withSftp(target, auth, res, run, timeout = 45_000) {
  const client = new Client();
  let rejectedKey = false;
  let complete;
  let ended;
  const opened = new Promise((resolve) => { complete = resolve; });
  const disconnected = new Promise((_, reject) => { ended = reject; });
  const stop = () => { if (!res.writableFinished) ended(failure(499, "SFTP request closed.")); };
  const timer = setTimeout(() => ended(failure(504, "The SFTP server took too long to respond.")), timeout);
  res.on("close", stop);
  client.on("error", (error) => ended(error));
  client.once("close", () => ended(failure(502, "The SFTP connection ended before this request completed.")));
  client.once("ready", () => client.sftp((error, sftp) => error ? ended(error) : complete(sftp)));

  try {
    client.connect({
      host: target.host, port: target.port, ...auth,
      hostVerifier: (key) => {
        const verified = timingSafeEqual(createHash("sha256").update(key).digest(), target.digest);
        if (!verified) rejectedKey = true;
        return verified;
      },
      readyTimeout: 12_000,
      keepaliveInterval: 10_000,
    });
    return await Promise.race([opened.then(run), disconnected]);
  } catch (error) {
    if (rejectedKey) throw failure(502, "The SFTP server's host key does not match Plato's configuration.");
    if (error.level === "client-authentication") throw failure(422, "The SFTP server rejected these credentials.");
    if (error.code === 2) throw failure(404, "The SFTP file or folder no longer exists.");
    if (error.code === 3) throw failure(403, "The SFTP account cannot read this file or folder.");
    throw error;
  } finally {
    clearTimeout(timer);
    res.off("close", stop);
    client.destroy();
  }
}

async function checkedRoot(sftp, configuredRoot, relative = "") {
  const basePath = await call(sftp, "realpath", configuredRoot);
  const root = await call(sftp, "realpath", relative ? posix.join(basePath, relative) : basePath);
  if (!basePath.startsWith("/") || !inside(basePath, root)) throw failure(404, "This folder is outside the SFTP location.");
  if (!(await call(sftp, "stat", root)).isDirectory()) throw failure(400, "Choose a directory on the SFTP server.");
  return root;
}

const source = (row) => ({
  id: row.id, kind: "sftp", name: row.name, serverId: row.server_id,
  address: row.directory ? "/" + row.directory : "/",
});

function createSftpRouter({ db }) {
  const router = express.Router();
  router.use(base, authenticateToken, (_req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    next();
  });

  const find = db.prepare("SELECT * FROM sftp_locations WHERE user_id = ? AND id = ?");
  const endpoint = (handler) => async (req, res) => {
    try { await handler(req, res); }
    catch (error) {
      if (res.destroyed) return;
      if (res.headersSent) return res.destroy();
      if (error.status) return jsonError(res, error.status, error.message);
      jsonError(res, 502, "Couldn’t complete the SFTP request. Check the server and credentials.");
    }
  };

  router.get(base, (req, res) => {
    const { servers } = configuration();
    const rows = db.prepare("SELECT * FROM sftp_locations WHERE user_id = ? ORDER BY name, id").all(req.user.id);
    res.json({ servers: Array.from(servers.values(), ({ id, label }) => ({ id, label })), sources: rows.map(source) });
  });

  router.post(base, endpoint(async (req, res) => {
    const id = req.user.id;
    const { name, serverId, directory = "", sourceId } = req.body ?? {};
    const { servers, key } = configuration();
    const target = servers.get(serverId);
    if (!target) return jsonError(res, 400, "Select an SFTP server configured by the Plato administrator.");
    const folder = typeof directory === "string" ? directory.trim().replace(/^\/+|\/+$/g, "") : null;
    if (folder === null || (folder && !relativeMediaPath(folder))) return jsonError(res, 400, "Enter a folder within the server’s library directory.");
    const auth = credentials(req.body);
    const prior = sourceId && find.get(id, sourceId);
    if (sourceId && !prior) return jsonError(res, 404, "SFTP location not found.");
    // A changed library directory is a different location. Keep old catalogue references tied to their original root.
    if (prior && (prior.server_id !== target.id || prior.directory !== folder || prior.server_identity !== target.identity)) {
      return jsonError(res, 409, "Add this server or directory as a new location.");
    }
    const locationId = prior?.id ?? randomUUID();
    const label = typeof name === "string" && name.trim() ? name.trim().slice(0, 100) : target.label;
    await withSftp(target, auth, res, async (sftp) => {
      const root = await checkedRoot(sftp, target.root, folder);
      await call(sftp, "readdir", root);
    });
    const sealed = encryptSecret(JSON.stringify(auth), key, id + "\0" + locationId);
    if (prior) {
      const changed = db.prepare("UPDATE sftp_locations SET name = ?, credentials = ? WHERE user_id = ? AND id = ? AND credentials = ?")
        .run(label, sealed, id, locationId, prior.credentials);
      if (!changed.changes) return jsonError(res, 409, "This location changed. Reload it before reconnecting.");
    } else {
      db.prepare("INSERT INTO sftp_locations (id, user_id, server_id, server_identity, name, directory, credentials) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .run(locationId, id, target.id, target.identity, label, folder, sealed);
    }
    res.json({ source: source(find.get(id, locationId)) });
  }));

  function location(req) {
    const { sourceId } = req.query;
    const id = req.user.id;
    const row = typeof sourceId === "string" && find.get(id, sourceId);
    if (!row) throw failure(404, "SFTP location not found.");
    const { key, servers } = configuration();
    const target = servers.get(row.server_id);
    if (!target || row.server_identity !== target.identity) {
      throw failure(409, "The SFTP server configuration changed. Add the updated server as a new location.");
    }
    let auth;
    try { auth = JSON.parse(decryptSecret(row.credentials, key, id + "\0" + row.id)); }
    catch { throw failure(409, "Reconnect this SFTP location to update its credentials."); }
    return { row, target, auth };
  }

  router.get(base + "/items", endpoint(async (req, res) => {
    const { row, target, auth } = location(req);
    const paths = await withSftp(target, auth, res, async (sftp) => {
      const root = await checkedRoot(sftp, target.root, row.directory);
      const folders = [""];
      const paths = [];
      while (folders.length) {
        const folder = folders.pop();
        const resolved = folder ? await call(sftp, "realpath", posix.join(root, folder)) : root;
        if (!inside(root, resolved)) continue;
        const entries = await call(sftp, "readdir", resolved);
        for (const entry of entries) {
          if (!relativeMediaPath(entry.filename) || entry.filename.includes("/") || entry.filename.startsWith(".")) continue;
          const path = folder ? folder + "/" + entry.filename : entry.filename;
          if (entry.attrs.isDirectory()) folders.push(path);
          else if (entry.attrs.isFile() && supportedMedia(path)) paths.push(path);
        }
      }
      return paths;
    });
    res.json({ paths });
  }));

  router.get(base + "/file", endpoint(async (req, res) => {
    const { row, target, auth } = location(req);
    const { path } = req.query;
    if (!relativeMediaPath(path) || !supportedMedia(path)) return jsonError(res, 404, "SFTP media file not found.");
    await withSftp(target, auth, res, async (sftp) => {
      const root = await checkedRoot(sftp, target.root, row.directory);
      const file = await call(sftp, "realpath", posix.join(root, path));
      if (file === root || !inside(root, file) || !(await call(sftp, "stat", file)).isFile()) {
        throw failure(404, "The file is outside this SFTP location.");
      }
      res.type("application/octet-stream").set("X-Content-Type-Options", "nosniff");
      await pipeline(sftp.createReadStream(file), res);
    }, 120_000);
  }));

  router.delete(base + "/:id", (req, res) => {
    db.prepare("DELETE FROM sftp_locations WHERE user_id = ? AND id = ?").run(req.user.id, req.params.id);
    res.json({ success: true });
  });

  return router;
}

module.exports = { createSftpRouter };
