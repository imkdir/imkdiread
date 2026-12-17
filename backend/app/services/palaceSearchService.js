const { createQuoteSearchService } = require("./quoteSearchService");
const { createConversationSearchService } = require("./conversationSearchService");
const { createHybridRanking } = require("./hybridSearchRanking");
const { BATCH_SIZE, failure, embed } = require("./retrievalEmbedding");

function createPalaceSearchService({ db }) {
  const quotes = createQuoteSearchService({ db });
  const conversations = createConversationSearchService({ db });
  const active = new Set();

  function plan(context, searchSources, limit) {
    const batch = [];
    let total = 0, indexed = 0, searchable = 0;
    for (const { source, mode } of searchSources) {
      if (mode !== "meaning") continue;
      const result = source.plan(context, limit - batch.length);
      batch.push(...result.batch.map(entry => ({ source, entry })));
      total += result.total;
      indexed += result.indexed;
      searchable += result.searchable;
    }
    return { batch, total, indexed, searchable };
  }

  function progress({ total, indexed }) {
    return { status: "indexing", total, indexed };
  }

  const prepare = db.transaction(plan);
  const commit = db.transaction((context, sources, batch, vectors) => {
    let index = 0;
    for (const { source, entry } of batch) {
      source.commit(context, entry, entry.text ? vectors[index++] : null);
    }
    return progress(plan(context, sources, 0));
  });
  const rank = db.transaction((context, sources, queryVector) => {
    if (queryVector) {
      const current = plan(context, sources, 0);
      if (current.indexed < current.total) return progress(current);
    }
    const ranking = createHybridRanking(context.query);
    for (const { source, mode } of sources) {
      if (mode !== "excluded") source.collect(context, ranking, mode === "meaning" ? queryVector : null);
    }
    return { status: "ready", matches: ranking.matches() };
  });

  return async ({ owner, query, quoteMode, conversationMode, range, apiKey, signal }) => {
    const sources = [{ source: quotes, mode: quoteMode }, { source: conversations, mode: conversationMode }];
    const context = { owner, range, query };
    signal.throwIfAborted();
    if (!sources.some(({ mode }) => mode === "meaning")) return rank.deferred(context, sources, null);
    if (active.has(owner)) throw failure(409, "A Memory Palace search is already running. Try again shortly.");
    active.add(owner);
    try {
      const planned = prepare.deferred(context, sources, BATCH_SIZE);
      if (planned.batch.length) {
        const texts = planned.batch.map(({ entry }) => entry.text).filter(Boolean);
        const vectors = texts.length ? await embed(texts, "RETRIEVAL_DOCUMENT", apiKey, signal) : [];
        signal.throwIfAborted();
        return commit.immediate(context, sources, planned.batch, vectors);
      }
      if (!planned.searchable) return rank.deferred(context, sources, null);
      // Both corpora use the same model and query task. One shared vector
      // permits direct cosine comparison without a second provider request.
      const [vector] = await embed([query], "RETRIEVAL_QUERY", apiKey, signal);
      signal.throwIfAborted();
      return rank.deferred(context, sources, vector);
    } finally {
      active.delete(owner);
    }
  };
}

module.exports = { createPalaceSearchService };
