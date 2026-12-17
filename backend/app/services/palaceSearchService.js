const { createQuoteSearchService } = require("./quoteSearchService");
const { createConversationSearchService } = require("./conversationSearchService");
const { createHybridRanking } = require("./hybridSearchRanking");
const { createQueryEmbeddingCache } = require("./queryEmbeddingCache");
const { BATCH_SIZE, QUERY_TASK, failure, embed } = require("./retrievalEmbedding");

function createPalaceSearchService({ db, openQueryCache }) {
  const quotes = createQuoteSearchService({ db });
  const conversations = createConversationSearchService({ db });
  const active = new Set();
  const queries = createQueryEmbeddingCache({ db, openDatabase: openQueryCache });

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
    const ranking = createHybridRanking(context.query);
    const [quoteSource, conversationSource] = sources;
    const vectorFor = ({ mode }) => mode === "meaning" ? queryVector : null;
    const hasSavedQuote = quoteSource.mode === "excluded" ? () => false :
      quotes.collect(context, ranking, vectorFor(quoteSource));
    if (conversationSource.mode !== "excluded") {
      conversations.collect(context, ranking, vectorFor(conversationSource), hasSavedQuote);
    }
    return { status: "ready", matches: ranking.matches() };
  });

  const readDay = db.transaction(context => ({
    quotes: quotes.listDay(context), conversations: conversations.listDay(context),
  }));

  const readActivity = db.transaction(context => ({
    quoteDates: quotes.listActivityDates(context),
    conversationDates: conversations.listActivityDates(context),
  }));

  async function search({ owner, query, quoteMode, conversationMode, range, apiKey, signal }) {
    const sources = [{ source: quotes, mode: quoteMode }, { source: conversations, mode: conversationMode }];
    const context = { owner, range, query };
    signal.throwIfAborted();
    if (!sources.some(({ mode }) => mode === "meaning")) return rank.deferred(context, sources, null);
    if (active.has(owner)) throw failure(409, "A Memory Palace search is already running. Try again shortly.");
    active.add(owner);
    try {
      // A previously embedded query never needs the provider again just
      // because documents were added or edited. Score valid stored vectors,
      // and still search today's authorized rows by keyword.
      const cached = queries.get(owner, query);
      if (cached) return rank.deferred(context, sources, cached);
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
      const [vector] = await embed([query], QUERY_TASK, apiKey, signal);
      signal.throwIfAborted();
      queries.put(owner, query, vector);
      return rank.deferred(context, sources, vector);
    } catch (error) {
      if (error.statusCode !== 429) throw error;
      signal.throwIfAborted();
      return { ...rank.deferred(context, sources, null), degraded: "gemini-quota" };
    } finally {
      active.delete(owner);
    }
  }

  return { search, day: readDay.deferred, activity: readActivity.deferred };
}

module.exports = { createPalaceSearchService };
