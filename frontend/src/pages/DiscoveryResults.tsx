import { Link } from "react-router-dom";
import { AppIcon } from "../components/AppIcon";
import { CachedQuotePreview } from "../components/CachedQuotePreview";
import type { AuthorArtwork } from "../services/authorsService";
import { isPersonalWorkId } from "../services/personalCatalogue";
import { prepareAuthorArtwork } from "../ui/panel/authorArtworkTransition";
import { DropCap } from "../ui/typography/DropCap";
import { SkeletonStatus } from "../ui/panel";
import "../components/QuoteConversationWorkspace.css";
import "../ui/conversation/ConversationMessages.css";
import "../ui/conversation/tokens.css";

export type QuoteMatch = { id: number; quote: string; work_id: string; title: string; page_number?: number | null };
export type LocalQuoteMatch = { id: string; text: string; href: string; title: string };
export type ConversationMatch = { id: number; quote_id: number; role: "user" | "assistant"; content: string; work_id: string; title: string };

// The catalogue currently stores biography prose, not structured vital dates
// or citizenship. Use the opening biographical sentence; don't invent fields.
function authorSubtitle(author: AuthorArtwork) {
  const bio = author.bio?.trim().replace(/\s+/g, " ");
  if (!bio) return "";
  const sentence = bio.match(/^.*?[.!?](?=\s|$)/)?.[0] ?? bio;
  return sentence.length > 220 ? `${sentence.slice(0, 217).trimEnd()}…` : sentence;
}

export function DiscoveryAuthors({ rows, onSelect }: { rows: AuthorArtwork[]; onSelect: (author: AuthorArtwork) => void }) {
  return <ul className="search-page__list" aria-label="Authors">
    {rows.map(author => <li key={author.id} className="search-page__result search-page__author-result">
      <button type="button" className="search-page__entity-button" onClick={event => {
        const avatar = event.currentTarget.querySelector<HTMLImageElement>("img");
        if (author.avatar_img_url && avatar?.complete && avatar.naturalWidth) prepareAuthorArtwork({ name: author.name, avatar: author.avatar_img_url, bio: author.bio ?? "", imageFrame: avatar.getBoundingClientRect(), fromSearchResult: true });
        onSelect(author);
      }}>
        <span className="search-page__author-avatar">
          {author.avatar_img_url ? <img src={author.avatar_img_url} alt="" onError={event => { event.currentTarget.hidden = true; }} /> : <AppIcon name="users" size={28} />}
        </span>
        <span className="search-page__entity-text"><span className="search-page__title">{author.name}</span>{authorSubtitle(author) && <span className="search-page__entity-subtitle">{authorSubtitle(author)}</span>}</span>
      </button>
    </li>)}
  </ul>;
}

export function DiscoveryQuotes({ rows, local, preview, onOpen }: { rows: QuoteMatch[]; local: LocalQuoteMatch[]; preview: boolean; onOpen?: () => void }) {
  return <ul className="reader-quotes reader-quotes__list search-page__quote-results" aria-label="Quotes">
    {rows.map(quote => <li key={quote.id} className="reader-quotes__note">
      <Link className="search-page__entity-link" to={`/quote/${quote.id}`} state={{ openBookInfo: true }} onClick={onOpen}>
        <CachedQuotePreview quoteId={quote.id} text={quote.quote} enabled={preview && !isPersonalWorkId(quote.work_id)} />
        <div className="reader-quotes__attribution">{quote.title}</div>
      </Link>
    </li>)}
    {local.map(quote => <li key={quote.id} className="reader-quotes__note">
      <Link className="search-page__entity-link" to={quote.href} state={{ openBookInfo: true }} onClick={onOpen}>
        <div className="reader-prose reader-quotes__reading-text"><DropCap text={quote.text} /></div><div className="reader-quotes__attribution">{quote.title}</div>
      </Link>
    </li>)}
  </ul>;
}

function HighlightedMatch({ content, query }: { content: string; query: string }) {
  // Render as text, never HTML. A bounded excerpt keeps a match in view even
  // for a long answer; the full transcript remains available on navigation.
  const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(`(${escaped})`, "giu");
  const first = content.search(pattern);
  const start = Math.max(0, first - 160);
  const end = Math.min(content.length, Math.max(start + 620, first + query.length + 160));
  const excerpt = content.slice(start, end);
  return <>{start > 0 && "…"}{excerpt.split(pattern).map((part, index) => index % 2 ? <mark key={index}>{part}</mark> : part)}{end < content.length && "…"}</>;
}

export function DiscoveryConversations({ rows, query, onOpen }: { rows: ConversationMatch[]; query: string; onOpen?: () => void }) {
  return <ul className="search-page__list search-page__conversation-results conv-message-presentation" aria-label="Conversations">
    {rows.map(row => <li key={row.id}>
      <Link className="search-page__entity-link" to={`/quote/${row.quote_id}`} state={{ openBookInfo: true, searchMessageId: row.id, searchQuoteId: row.quote_id }} onClick={onOpen}>
        <div className={`conv-msg conv-msg--${row.role}`}><div className="conv-msg__bubble"><p className="conv-msg__text"><HighlightedMatch content={row.content} query={query} /></p></div></div>
        <div className="search-page__entity-subtitle">{row.title} · {row.role === "user" ? "Message" : "Response"}</div>
      </Link>
    </li>)}
  </ul>;
}

export function DiscoveryStatus({ pending, error, count, label, onRetry }: { pending: boolean; error?: string; count: number; label: string; onRetry: () => void }) {
  return <>{pending && <SkeletonStatus label={`Searching ${label.toLowerCase()}`} />}{error && <p className="search-page__status" role="status">{error} <button type="button" onClick={onRetry}>Retry</button></p>}{!pending && !error && !count && <p className="search-page__status">No matching {label.toLowerCase()}.</p>}</>;
}
