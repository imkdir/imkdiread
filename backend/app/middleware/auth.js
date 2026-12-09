const jwt = require("jsonwebtoken");
const { jsonError } = require("../utils/errorHelpers");

function createAuthorization({ accountAuthority }) {
  const { resolveAccount, isAdministrator } = accountAuthority;

  function privateResponse(res) {
    res.vary("Authorization");
    res.set("Cache-Control", "private, no-store");
  }

  function authenticateToken(req, res, next) {
    privateResponse(res);
    const header = req.headers.authorization;
    const match = typeof header === "string" && /^Bearer +([^\s,]+)$/i.exec(header);
    if (!match) return jsonError(res, 401, "Access denied. Please log in.");

    let claims;
    try {
      claims = jwt.verify(match[1], process.env.JWT_SECRET, { algorithms: ["HS256"] });
    } catch {
      return jsonError(res, 403, "Invalid or expired token.");
    }

    // Do not trust role/username claims, or allow deleted accounts to act.
    // A database error is not an authentication failure: let Express handle it.
    const account = resolveAccount(claims?.id);
    if (!account) return jsonError(res, 403, "Invalid or expired token.");
    req.user = account;
    return next();
  }

  function allowGuestReader(req, res, next) {
    privateResponse(res);
    // Guest access is explicit absence of credentials, not failed authentication.
    return req.headers.authorization === undefined ? next() : authenticateToken(req, res, next);
  }

  function requireAdmin(req, res, next) {
    if (!req.user) return jsonError(res, 401, "Access denied. Please log in.");
    if (!isAdministrator(req.user)) {
      return jsonError(res, 403, "Admin privileges required.");
    }
    return next();
  }

  return { authenticateToken, allowGuestReader, requireAdmin, isAdministrator };
}

module.exports = { createAuthorization };
