const { randomBytes } = require("node:crypto");

// 128 bits of entropy, encoded as 22 URL-safe characters.
const validShortToken = value => typeof value === "string" && /^[A-Za-z0-9_-]{22}$/.test(value);
const newShortToken = () => randomBytes(16).toString("base64url");

function allocateShortToken(insert) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const token = newShortToken();
    if (insert(token).changes === 1) return token;
  }
  throw new Error("Unable to allocate share identifier.");
}

function shortShareLinks(origin, kind, token, hasImage = true) {
  return {
    url: `${origin}/${kind}/${token}`,
    ...(hasImage ? { imageUrl: `${origin}/api/share/${kind}/${token}/image.png` } : {}),
  };
}

module.exports = { validShortToken, allocateShortToken, shortShareLinks };
