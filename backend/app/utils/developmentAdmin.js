const { randomUUID } = require("node:crypto");
const bcrypt = require("bcryptjs");
const { asNonEmptyString } = require("./validators");

function seedDevelopmentAdmin(db) {
  const username = asNonEmptyString(process.env.ADMIN_USERNAME);
  const password = asNonEmptyString(process.env.ADMIN_PASSWORD);
  if (!username || !password) return;

  const existingUser = db.prepare("SELECT 1 FROM users WHERE username = ?");
  if (existingUser.get(username)) return;

  const result = db.prepare(`
    INSERT INTO users (id, username, password_hash, role)
    VALUES (?, ?, ?, 'admin')
    ON CONFLICT(username) DO NOTHING
  `).run(randomUUID(), username, bcrypt.hashSync(password, 10));

  if (result.changes) console.log(`Created development admin account for ${username}.`);
}

module.exports = { seedDevelopmentAdmin };
