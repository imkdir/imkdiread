const { isIP } = require("node:net");
const { jsonError } = require("../utils/errorHelpers");

const windowMs = 60 * 60 * 1000;
const perSource = 8;
const globalLimit = 48;

const normalize = address => address?.replace(/^::ffff:(?=\d+\.)/i, "");

function sourceAddress(req) {
  const peer = normalize(req.socket.remoteAddress);
  if (peer === "127.0.0.1" || peer === "::1") {
    // The local reverse proxy supplies the last hop. Never use a
    // client-provided leftmost value, or any forwarding from a direct peer.
    const header = req.headers["x-forwarded-for"];
    const forwarded = typeof header === "string" ? normalize(header.split(",").at(-1).trim()) : undefined;
    if (forwarded && isIP(forwarded)) return forwarded;
  }
  return peer || "unknown";
}

// Per-process bounded state; source addresses are not persisted or logged.
function createSignupBudget() {
  let resetAt = 0;
  let total = 0;
  const counts = new Map();
  return (req, res, next) => {
    const now = Date.now();
    if (now >= resetAt) {
      resetAt = now + windowMs;
      total = 0;
      counts.clear();
    }
    const source = sourceAddress(req);
    const attempts = counts.get(source) ?? 0;
    if (attempts >= perSource || total >= globalLimit) {
      res.set("Retry-After", String(Math.ceil((resetAt - now) / 1000)));
      res.set("Cache-Control", "private, no-store");
      return jsonError(res, 429, "Too many sign-up attempts. Please try again later.");
    }
    total++;
    counts.set(source, attempts + 1);
    next();
  };
}

module.exports = { createSignupBudget };
