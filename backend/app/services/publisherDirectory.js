const publisherName = value => typeof value === "string" ? value.trim().slice(0, 160) : "";
const validPublisher = value => value === undefined || (typeof value === "string" && value.trim().length <= 160 && !/\p{Cc}/u.test(value.trim()));

function rememberPublisher(db, value) {
  const name = publisherName(value);
  if (!name) return "";
  const key = name.normalize("NFKC").toLowerCase();
  db.prepare("INSERT OR IGNORE INTO publishers (name_key, name) VALUES (?, ?)").run(key, name);
  return db.prepare("SELECT name FROM publishers WHERE name_key = ?").get(key).name;
}

module.exports = { publisherName, validPublisher, rememberPublisher };
