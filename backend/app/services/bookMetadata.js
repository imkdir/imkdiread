const { setTimeout: delay } = require("node:timers/promises");

const OPEN_LIBRARY = "open-library";
const GOOGLE_BOOKS = "google-books";
const cacheTTL = 30 * 60_000;

function clean(value, max = 240) {
  return typeof value === "string" ? value.replace(/<[^>]*>/g, "").trim().slice(0, max) : "";
}

function values(input, limit = 12) {
  return Array.isArray(input) ? [...new Set(input.map((value) => clean(value, 120)).filter(Boolean))].slice(0, limit) : [];
}

function isbn13(value) {
  const isbn = String(value ?? "").replace(/[ -]/g, "").toUpperCase();
  const checksum = (digits) => (10 - [...digits].reduce((sum, digit, index) => sum + Number(digit) * (index % 2 ? 3 : 1), 0) % 10) % 10;
  if (/^97[89]\d{10}$/.test(isbn) && checksum(isbn.slice(0, -1)) === Number(isbn.at(-1))) return isbn;
  if (/^\d{9}[0-9X]$/.test(isbn)) {
    const total = [...isbn].reduce((sum, digit, index) => sum + (digit === "X" ? 10 : Number(digit)) * (10 - index), 0);
    if (total % 11 === 0) {
      const stem = "978" + isbn.slice(0, -1);
      return stem + checksum(stem);
    }
  }
  return "";
}

function bookReference(value) {
  const { provider, id } = value ?? {};
  if (typeof id !== "string") return undefined;
  if (provider === "catalogue" && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,159}$/.test(id)) return { provider, id };
  if (provider === OPEN_LIBRARY && /^\/(?:works\/OL\d+W|books\/OL\d+M)$/.test(id)) return { provider, id };
  if (provider === GOOGLE_BOOKS && /^[a-z0-9_-]{1,100}$/i.test(id)) return { provider, id };
  return undefined;
}

const readYear = (value) => clean(value).match(/\b\d{4}\b/)?.[0] ?? "";
const workYear = (value) => Number.isSafeInteger(value) && value !== 0 && Math.abs(value) <= 9999 ? value : undefined;

function cover(coverId) {
  return Number.isSafeInteger(coverId) && coverId > 0 ? "https://covers.openlibrary.org/b/id/" + coverId + "-M.jpg" : "";
}

function bookCoverURL(value) {
  return typeof value === "string" && /^https:\/\/covers\.openlibrary\.org\/b\/id\/[1-9]\d{0,15}-M\.jpg$/.test(value) ? value : "";
}

function coverChoices(ids, fallback) {
  return [...new Set([fallback, ...(Array.isArray(ids) ? ids.slice(0, 12).map(cover) : [])].filter(Boolean))].slice(0, 5);
}

function googleCover(id) {
  const query = new URLSearchParams({ id, printsec: "frontcover", img: "1", zoom: "1" });
  return "https://books.google.com/books/content?" + query;
}

function createBookMetadataLookup({ fetchBook = fetch } = {}) {
  const openCache = new Map();
  const pending = new Map();
  let nextOpenRequest = 0;

  async function request(url, headers, missing = false) {
    const response = await fetchBook(url, { headers, signal: AbortSignal.timeout(8_000) });
    if (missing && response.status === 404) return null;
    if (!response.ok) throw new Error("Provider HTTP " + response.status);
    return response.json();
  }

  async function openRequest(path, params, missing) {
    const now = Date.now();
    const readyAt = Math.max(now, nextOpenRequest);
    if (readyAt - now > 8_000) throw new Error("Open Library request queue is busy");
    nextOpenRequest = readyAt + 1100;
    if (readyAt > now) await delay(readyAt - now);
    const contact = process.env.OPEN_LIBRARY_CONTACT?.trim();
    return request("https://openlibrary.org" + path + (params ? "?" + new URLSearchParams(params) : ""), contact
      ? { "User-Agent": "Plato (" + contact + ")", Accept: "application/json" }
      : { Accept: "application/json" }, missing);
  }

  function parseAuthorRefs(names, keys) {
    const seen = new Set();
    const refs = [];
    if (!Array.isArray(names)) return refs;
    for (let index = 0; index < names.length && refs.length < 12; index += 1) {
      const name = clean(names[index], 120);
      if (!name || seen.has(name.toLowerCase())) continue;
      seen.add(name.toLowerCase());
      const rawKey = Array.isArray(keys) && typeof keys[index] === "string"
        ? keys[index].trim().replace(/^\/authors\//, "")
        : "";
      refs.push(/^OL\d+A$/.test(rawKey) ? { name, openLibraryId: rawKey } : { name });
    }
    return refs;
  }

  function openWork(data) {
    const reference = bookReference({ provider: OPEN_LIBRARY, id: data?.key });
    const title = clean(data?.title);
    if (!reference || !title) return null;
    const authorRefs = parseAuthorRefs(data?.author_name, data?.author_key);
    return { reference, work: { title, authors: values(data.author_name), tags: values(data.subject, 6), description: "", publicationYear: workYear(data.first_publish_year) },
      authorRefs, label: readYear(String(data.first_publish_year ?? "")), coverUrl: cover(data.cover_i) };
  }

  async function openLibrary(query) {
    const { title, author, isbn } = query;
    const fields = "key,title,author_name,author_key,subject,first_publish_year,cover_i";
    if (!isbn) {
      const result = await openRequest("/search.json", { title, ...(author && { author }), fields, limit: "5" });
      const matches = (result.docs ?? []).map(openWork).filter(Boolean).slice(0, 5);
      const first = matches[0];
      if (first?.reference.id.startsWith("/works/")) {
        const details = await openRequest(first.reference.id + ".json", undefined, true).catch(() => null);
        first.work.description = clean(details?.description?.value ?? details?.description, 2400);
        first.coverUrls = coverChoices(details?.covers, first.coverUrl);
      }
      return matches;
    }
    const data = await openRequest("/isbn/" + isbn + ".json", undefined, true);
    if (!data) return [];
    const reference = bookReference({ provider: OPEN_LIBRARY, id: data.key });
    if (!reference || !clean(data.title)) return [];
    const known = [...values(data.isbn_13), ...values(data.isbn_10)].map(isbn13).filter(Boolean);
    if (known.length && !known.includes(isbn)) return [];
    const result = await openRequest("/search.json", { isbn, fields, limit: "1" }).catch(() => null);
    const hit = (result?.docs ?? []).map(openWork).find(Boolean);
    const isbnAuthorKeys = Array.isArray(data.authors)
      ? data.authors.map((entry) => typeof entry?.key === "string" ? entry.key.replace(/^\/authors\//, "") : "")
        .filter((id) => /^OL\d+A$/.test(id))
      : [];
    const authorRefs = hit?.authorRefs?.length
      ? hit.authorRefs
      : isbnAuthorKeys.map((openLibraryId) => ({ name: "", openLibraryId }));
    const description = data.description?.value ?? data.description;
    return [{
      reference,
      work: {
        title: clean(data.title),
        publicationYear: hit?.work.publicationYear,
        authors: hit?.work.authors ?? [],
        tags: hit?.work.tags ?? values(data.subjects, 6),
        description: clean(description, 2400),
      },
      authorRefs,
      edition: { isbn, publisher: values(data.publishers, 1)[0] ?? "", year: readYear(data.publish_date),
        language: clean(data.languages?.[0]?.key?.split("/").at(-1), 12) },
      coverUrl: cover(data.covers?.[0]) || hit?.coverUrl || "",
      coverUrls: coverChoices(data.covers, cover(data.covers?.[0]) || hit?.coverUrl),
    }];
  }

  async function googleBooks(query, key) {
    const { title, author, isbn } = query;
    const q = isbn ? "isbn:" + isbn : 'intitle:"' + title.replaceAll('"', ' ') + '"' +
      (author ? ' inauthor:"' + author.replaceAll('"', ' ') + '"' : "");
    const params = new URLSearchParams({
      q, key, maxResults: "5", printType: "books",
      fields: "items(id,volumeInfo(title,authors,publisher,publishedDate,language,industryIdentifiers,imageLinks))",
    });
    const data = await request("https://www.googleapis.com/books/v1/volumes?" + params);
    return (data.items ?? []).flatMap(({ id, volumeInfo: item = {} }) => {
      const reference = bookReference({ provider: GOOGLE_BOOKS, id });
      const matched = (item.industryIdentifiers ?? []).some(({ identifier }) => isbn13(identifier) === isbn && isbn);
      if (!reference || !clean(item.title) || (isbn && !matched)) return [];
      return [{
        reference,
        work: { title: clean(item.title), authors: values(item.authors), tags: [], description: "" },
        edition: matched ? { isbn, publisher: clean(item.publisher, 160), year: readYear(item.publishedDate), language: clean(item.language, 12) } : undefined,
        label: [clean(item.publisher, 160), readYear(item.publishedDate)].filter(Boolean).join(" · "),
        coverUrl: item.imageLinks?.thumbnail ? googleCover(reference.id) : "",
      }];
    }).slice(0, 5);
  }

  async function cachedOpenLibrary(query, key) {
    const entry = openCache.get(key);
    if (entry?.expires > Date.now()) return entry.matches;
    const matches = await openLibrary(query);
    if (openCache.size >= 256) openCache.delete(openCache.keys().next().value);
    openCache.set(key, { expires: Date.now() + cacheTTL, matches });
    return matches;
  }

  async function search(query, key) {
    const googleKey = process.env.GOOGLE_BOOKS_API_KEY?.trim();
    const providers = [[OPEN_LIBRARY, () => cachedOpenLibrary(query, key)]];
    if (googleKey) providers.push([GOOGLE_BOOKS, () => googleBooks(query, googleKey)]);
    const results = await Promise.allSettled(providers.map(([, lookup]) => lookup()));
    const matches = results.flatMap((result) => result.status === "fulfilled" ? result.value : []);
    const unavailable = providers.filter((_, index) => results[index].status === "rejected").map(([provider]) => provider);
    return { matches, unavailable, googleConfigured: Boolean(googleKey) };
  }

  return async (query) => {
    const key = JSON.stringify([query.isbn, query.title.toLowerCase(), query.author.toLowerCase()]);
    if (pending.has(key)) return pending.get(key);
    const job = search(query, key);
    pending.set(key, job);
    try {
      return await job;
    } finally {
      pending.delete(key);
    }
  };
}

function createAuthorMetadataLookup({ fetchAuthor = (...args) => fetch(...args) } = {}) {
  const authorCache = new Map();
  let nextOpenRequest = 0;

  async function openRequest(pathname, params, missing = false) {
    const now = Date.now();
    const readyAt = Math.max(now, nextOpenRequest);
    if (readyAt - now > 8_000) throw new Error("Open Library request queue is busy");
    nextOpenRequest = readyAt + 350;
    if (readyAt > now) await delay(readyAt - now);
    const contact = process.env.OPEN_LIBRARY_CONTACT?.trim();
    const url = "https://openlibrary.org" + pathname + (params ? "?" + new URLSearchParams(params) : "");
    const response = await fetchAuthor(url, {
      headers: contact
        ? { "User-Agent": "Plato (" + contact + ")", Accept: "application/json" }
        : { Accept: "application/json" },
      signal: AbortSignal.timeout(8_000),
    });
    if (missing && response.status === 404) return null;
    if (!response.ok) throw new Error("Provider HTTP " + response.status);
    return response.json();
  }

  function normalizeOlid(value) {
    const cleaned = typeof value === "string" ? value.trim().replace(/^\/authors\//, "") : "";
    return /^OL\d+A$/.test(cleaned) ? cleaned : "";
  }

  async function fetchAuthorDetails({ name = "", openLibraryId = "" } = {}) {
    const cleanedName = clean(name, 120);
    let olid = normalizeOlid(openLibraryId);
    const cacheKey = olid ? "id:" + olid : cleanedName ? "name:" + cleanedName.toLowerCase() : "";
    if (!cacheKey) return null;

    const cached = authorCache.get(cacheKey);
    if (cached && cached.expires > Date.now()) return cached.value;

    if (!olid && cleanedName) {
      const search = await openRequest("/search/authors.json", { q: cleanedName, limit: "5" }).catch(() => null);
      const docs = Array.isArray(search?.docs) ? search.docs : [];
      const exact = docs.find((doc) => clean(doc?.name, 120).toLowerCase() === cleanedName.toLowerCase());
      const best = exact || docs[0];
      olid = normalizeOlid(best?.key);
    }

    let detail = null;
    if (olid) {
      detail = await openRequest(`/authors/${olid}.json`, undefined, true).catch(() => null);
    }

    const photoId = Array.isArray(detail?.photos)
      ? detail.photos.find((id) => Number.isSafeInteger(id) && id > 0)
      : undefined;
    const value = {
      name: clean(detail?.name, 120) || cleanedName,
      bio: clean(detail?.bio?.value ?? detail?.bio, 2400),
      avatarUrl: photoId ? `https://covers.openlibrary.org/a/id/${photoId}-M.jpg` : "",
      openLibraryId: olid,
    };
    if (!value.name) return null;

    if (authorCache.size >= 256) authorCache.delete(authorCache.keys().next().value);
    authorCache.set(cacheKey, { expires: Date.now() + cacheTTL, value });
    if (olid) authorCache.set("id:" + olid, { expires: Date.now() + cacheTTL, value });
    return value;
  }

  async function findBookAuthors({ title = "", isbn = "" } = {}) {
    const normalizedIsbn = isbn ? isbn13(isbn) : "";
    const cleanedTitle = clean(title, 240);
    if (!normalizedIsbn && !cleanedTitle) return [];

    let docs = [];
    if (normalizedIsbn) {
      const search = await openRequest("/search.json", {
        isbn: normalizedIsbn,
        fields: "author_name,author_key",
        limit: "1",
      }).catch(() => null);
      docs = Array.isArray(search?.docs) ? search.docs : [];
      if (!docs.length) {
        const edition = await openRequest(`/isbn/${normalizedIsbn}.json`, undefined, true).catch(() => null);
        const keys = Array.isArray(edition?.authors)
          ? edition.authors.map((entry) => normalizeOlid(entry?.key)).filter(Boolean)
          : [];
        return keys.slice(0, 6).map((openLibraryId) => ({ name: "", openLibraryId }));
      }
    } else {
      const search = await openRequest("/search.json", {
        title: cleanedTitle,
        fields: "author_name,author_key",
        limit: "1",
      }).catch(() => null);
      docs = Array.isArray(search?.docs) ? search.docs : [];
    }

    const first = docs[0];
    if (!first || !Array.isArray(first.author_name)) return [];
    const seen = new Set();
    const refs = [];
    for (let index = 0; index < first.author_name.length && refs.length < 6; index += 1) {
      const authorName = clean(first.author_name[index], 120);
      if (!authorName || seen.has(authorName.toLowerCase())) continue;
      seen.add(authorName.toLowerCase());
      const openLibraryId = normalizeOlid(Array.isArray(first.author_key) ? first.author_key[index] : "");
      refs.push(openLibraryId ? { name: authorName, openLibraryId } : { name: authorName });
    }
    return refs;
  }

  return { fetchAuthorDetails, findBookAuthors };
}

module.exports = { createBookMetadataLookup, createAuthorMetadataLookup, isbn13, bookReference, bookCoverURL };
