// Never place user credentials in payloads, URLs, logs or persistence.
function suppliedGeminiKey(req) {
  const key = req.get("X-Gemini-Api-Key");
  if (key === undefined) return undefined;
  // Treat provider credentials as opaque tokens. In particular, the newer
  // Google authorization keys contain a period. Reject only unsafe header
  // values (including combined duplicate headers) and excessive length.
  if (key.length > 2048 || !/^[\x21-\x7e]+$/.test(key) || key.includes(",")) {
    throw Object.assign(new Error("Invalid Gemini API key format."), { statusCode: 400 });
  }
  return key;
}

module.exports = { suppliedGeminiKey };
