const Database = require("better-sqlite3");

const SUBJECT = "New Plato signup";
const BODY = "One new account registered on Plato.";
const RETRY_WINDOW = 23 * 60 * 60 * 1000; // Stay inside Resend's 24-hour deduplication window.

async function sendSignupNotices(db, { apiKey, from, to }, { request = fetch, now = Date.now } = {}) {
  if (!apiKey || !from || !to) throw new Error("Resend signup notice configuration is incomplete.");
  const expired = now() - RETRY_WINDOW;
  const { review } = db.prepare("SELECT COUNT(*) AS review FROM signup_notices WHERE sent_at IS NULL AND attempted_at <= ?").get(expired);
  const pending = db.prepare(`SELECT id, attempted_at FROM signup_notices
    WHERE sent_at IS NULL AND (attempted_at IS NULL OR attempted_at > ?)
    ORDER BY queued_at, id LIMIT 10`).all(expired);
  const begin = db.prepare("UPDATE signup_notices SET attempted_at = ? WHERE id = ? AND attempted_at IS NULL");
  const finish = db.prepare("UPDATE signup_notices SET sent_at = ?, delivery_id = ? WHERE id = ? AND sent_at IS NULL");
  let sent = 0;
  for (const notice of pending) {
    const started = now();
    if (notice.attempted_at !== null && started - notice.attempted_at >= RETRY_WINDOW) break;
    begin.run(started, notice.id);
    let response;
    try {
      response = await request("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
          "Idempotency-Key": `plato-signup/${notice.id}`,
        },
        body: JSON.stringify({ from, to: [to], subject: SUBJECT, text: BODY }),
        signal: AbortSignal.timeout(8_000),
      });
    } catch {
      throw new Error("Signup email request did not complete. It will retry with the same key.");
    }
    if (!response.ok) {
      // Definite rejection did not send an email. Keep the event pending.
      // Do not clear prior ambiguous attempts merely because this retry failed.
      if (notice.attempted_at === null && [400, 401, 403, 422, 429].includes(response.status)) {
        db.prepare("UPDATE signup_notices SET attempted_at = NULL WHERE id = ? AND attempted_at = ?")
          .run(notice.id, started);
      }
      throw new Error(`Resend returned HTTP ${response.status}. The signup notice remains pending.`);
    }
    const { id } = await response.json();
    if (!id || typeof id !== "string") throw new Error("Resend did not return a delivery receipt.");
    sent += finish.run(now(), id, notice.id).changes;
  }
  return { sent, review };
}

if (require.main === module) {
  const { DB_PATH, RESEND_API_KEY, PLATO_NOTICE_FROM, PLATO_NOTICE_TO } = process.env;
  if (!DB_PATH) throw new Error("DB_PATH is required.");
  const db = new Database(DB_PATH, { fileMustExist: true, timeout: 5000 });
  sendSignupNotices(db, { apiKey: RESEND_API_KEY, from: PLATO_NOTICE_FROM, to: PLATO_NOTICE_TO })
    .then(({ sent, review }) => {
      if (sent) console.log(`Resend accepted ${sent} signup notice(s).`);
      if (review) {
        console.error(`${review} signup notice(s) need delivery review before retrying.`);
        process.exitCode = 1;
      }
    }).catch(error => {
      console.error(error.message);
      process.exitCode = 1;
    }).finally(() => db.close());
}
module.exports = { sendSignupNotices };
