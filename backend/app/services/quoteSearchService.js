const { createHash } = require("node:crypto");
const { MODEL_REVISION, cosine } = require("./retrievalEmbedding");

const digest = text => createHash("sha256").update(text).digest("hex");

// Compare full text rather than a displayed snippet or an embedding prefix.
const quoteTextKey = text => text.normalize("NFC").trim().replace(/\s+/gu, " ");

const quoteTitle = value => typeof value === "string" ? value : "Quote";

function projectQuote({ id, text, title, pageNumber, createdAt }) {
  return { id, text, title: quoteTitle(title), pageNumber, createdAt };
}

function createQuoteSearchService({ db }) {
  // Saved quotes are their own authority, not inferred from a transcript or
  // its captured reader source. Restrict the date before ranking or indexing.
  const from = "FROM work_quotes q";
  const joins = `LEFT JOIN works w ON w.id = q.work_id
    LEFT JOIN library_work_memberships m
      ON m.id = COALESCE(q.private_source_membership_id, q.personal_work_id) AND m.user_id = q.user_id
    LEFT JOIN works linked ON linked.id = m.logical_work_id`;
  const where = `WHERE q.user_id = @owner AND q.quote_hidden = 0 AND q.quote <> ''
    AND (@start IS NULL OR (julianday(q.created_at) >= julianday(@start)
      AND julianday(q.created_at) < julianday(@end)))`;
  const scope = ({ owner, range }) => ({ owner, start: range?.start ?? null, end: range?.end ?? null });
  const withVectors = `LEFT JOIN quote_semantic_embeddings e
    ON e.quote_id = q.id AND e.model_revision = @revision`;
  const source = `q.id, q.quote AS text, q.page_number AS pageNumber, q.created_at AS createdAt,
    julianday(q.created_at) AS recent,
    COALESCE(w.title, linked.title,
      CASE WHEN json_valid(m.metadata) THEN json_extract(m.metadata, '$.title') END, 'Quote') AS title`;
  const texts = db.prepare(`SELECT ${source} ${from} ${joins} ${where}`);
  const day = db.prepare(`SELECT ${source} ${from} ${joins} ${where} ORDER BY recent DESC, q.id DESC`);
  const activity = db.prepare(`SELECT DISTINCT q.created_at AS createdAt ${from} ${where}`);
  const vectors = db.prepare(`SELECT ${source}, e.content_hash, e.vector ${from} ${joins} ${withVectors} ${where}`);
  const inventory = db.prepare(`SELECT q.id, q.quote AS text, e.content_hash ${from} ${withVectors} ${where} ORDER BY q.id DESC`);
  const current = db.prepare(`SELECT q.quote AS text ${from} ${where} AND q.id = @id`);
  const store = db.prepare(`INSERT INTO quote_semantic_embeddings (quote_id, model_revision, content_hash, vector)
    VALUES (?, ?, ?, ?) ON CONFLICT(quote_id) DO UPDATE SET
    model_revision = excluded.model_revision, content_hash = excluded.content_hash, vector = excluded.vector`);

  function plan(context, limit) {
    const batch = [];
    let total = 0;
    let indexed = 0;
    for (const { id, text, content_hash } of inventory.iterate({ ...scope(context), revision: MODEL_REVISION })) {
      total++;
      const hash = digest(text);
      if (hash === content_hash) indexed++;
      else if (batch.length < limit) batch.push({ id, hash, text });
    }
    return { batch, total, indexed, searchable: indexed };
  }

  function commit(context, entry, vector) {
    const row = current.get({ ...scope(context), id: entry.id });
    if (row && digest(row.text) === entry.hash) store.run(entry.id, MODEL_REVISION, entry.hash, vector);
  }

  function collect(context, ranking, queryVector) {
    const rows = queryVector
      ? vectors.iterate({ ...scope(context), revision: MODEL_REVISION })
      : texts.iterate(scope(context));
    const savedTexts = new Set();
    for (const row of rows) {
      const { id, text, recent, content_hash, vector } = row;
      const textKey = quoteTextKey(text);
      if (!textKey) continue;
      savedTexts.add(textKey);
      const currentVector = vector && content_hash === digest(text) ? vector : null;
      ranking.add({
        key: "quote:" + textKey, id, recent, score: currentVector ? cosine(queryVector, currentVector) : null,
        text, title: quoteTitle(row.title),
        project: () => ({ kind: "quote", ...projectQuote(row) }),
      });
    }
    return text => savedTexts.has(quoteTextKey(text));
  }

  const listDay = context => day.all(scope(context)).map(projectQuote);
  const listActivityDates = context => activity.all(scope(context)).map(({ createdAt }) => createdAt);
  return { plan, commit, collect, listDay, listActivityDates };
}

module.exports = { createQuoteSearchService };
