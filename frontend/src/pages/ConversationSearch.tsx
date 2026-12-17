import { useRef, useState } from "react";
import { Link } from "react-router-dom";
import type { AccountScope } from "../application/accountScope";
import { useHasGeminiKey } from "../hooks/useConversationPreferences";
import { useConversationSearch } from "../hooks/useQuoteSearch";
import { CollectionEmpty, CollectionItems, CollectionSearch } from "../ui/collection";
import { SearchConsent } from "../ui/collection/SearchConsent";
import { PanelBody, PanelButton, PanelHeader, PanelIssue, PanelLayout, PanelNavButton } from "../ui/panel";

// Unlike the library query, private message searches stay out of the URL,
// catalogue suggestions, and author lookup. Leaving this view cancels the run.
export function ConversationSearch({ scope, inBookmark, onBack, onOpen }: {
  scope: AccountScope; inBookmark: boolean; onBack: () => void; onOpen?: () => void;
}) {
  const [query, setQuery] = useState("");
  const searchField = useRef<HTMLInputElement>(null);
  const hasKey = useHasGeminiKey(scope.accountId);
  const { search, clear, running, progress, result, error, dismissError,
    consentOpen, disclosure, approveConsent, dismissConsent } = useConversationSearch(scope);
  const label = running ? "Cancel conversation search" : hasKey ? "Search conversations by meaning" : "Search conversations by keyword";
  const submit = () => { if (!running && query.trim()) void search(query); };
  return <PanelLayout className="search-page">
    <PanelHeader layout="search" leading={<PanelNavButton aria-label="Back to library search" onClick={onBack} />}
      trailing={<PanelButton variant="text" style={{ minInlineSize: "8ch" }} aria-label={label} title={label} disabled={!running && !query.trim()}
        onClick={running ? clear : consentOpen ? dismissConsent : submit}>{running ? "Cancel" : "Search"}</PanelButton>}>
      <CollectionSearch ref={searchField} id={inBookmark ? "reader-search-input" : "global-search-input"}
        aria-label="Search conversations" placeholder="Search conversations…" autoFocus autoComplete="off"
        value={query} onValueChange={value => { clear(); setQuery(value); }}
        onKeyDown={event => {
          if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
          event.preventDefault();
          submit();
        }} />
    </PanelHeader>
    {error && <PanelIssue key={error} message={error} onDismiss={dismissError} />}
    <PanelBody gap="sm" className="search-page__results">
      {consentOpen && <SearchConsent anchor={searchField} disclosure={disclosure} onApprove={approveConsent} onDismiss={dismissConsent} />}
      {running && <CollectionEmpty>{progress ? `Indexing messages · ${progress.indexed}/${progress.total}` : "Searching conversations…"}</CollectionEmpty>}
      {!running && !error && !result && <CollectionEmpty>{hasKey
        ? "Search your messages and replies across books by meaning."
        : "Search your messages and replies across books by keyword."}</CollectionEmpty>}
      {result && (result.matches.length ? <CollectionItems label={result.mode === "meaning" ? "Conversations ranked by meaning" : "Matching conversations"}
        className="search-page__list" pending={false}>
        {result.matches.map(match => <li key={match.conversationId} className="search-page__result">
          <div className="search-page__book">
            <Link className="search-page__title"
              to={`/work/${encodeURIComponent(match.workId)}/conversation/${match.conversationId}`}
              state={{ searchQuoteId: match.conversationId, searchMessageId: match.messageId }} onClick={onOpen}>
              <span className="search-page__title-text">{match.title}</span>
            </Link>
            <span>{match.workTitle} · {match.role === "user" ? "You" : "Assistant"}</span>
            <span>{match.excerpt}</span>
          </div>
        </li>)}
      </CollectionItems> : <CollectionEmpty>No matching conversations.</CollectionEmpty>)}
    </PanelBody>
  </PanelLayout>;
}
