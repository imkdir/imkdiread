import type { MetadataCandidate } from "../../application/catalogueRecords";
import type { BookReference } from "../../domain/catalogue";
import { PanelButton } from "../../ui/panel";

const googleAttribution = "https://books.google.com/googlebooks/images/poweredby.png";
const googleBookURL = (id: string) => "https://books.google.com/books?id=" + id;

/** Shared metadata result presentation; applying a candidate remains editor-owned. */
export function EditorMetadataMatches({ matches, reference, showMatches = true, disabled, onSelect }: {
  matches: readonly MetadataCandidate[];
  reference?: BookReference | null;
  showMatches?: boolean;
  disabled: boolean;
  onSelect: (match: MetadataCandidate) => void;
}) {
  return <>
    {showMatches && matches.length > 0 && <section className="personal-metadata-lookup" aria-label="Google Books">
      <h3>Google Books</h3>
      <ul>
        {matches.map(match => <li key={match.reference.id}>
          <PanelButton variant="text" size="sm" disabled={disabled} onClick={() => onSelect(match)}>{match.work.title}</PanelButton>
          <a href={googleBookURL(match.reference.id)} target="_blank" rel="noreferrer">Open on Google Books</a>
        </li>)}
      </ul>
    </section>}
    {reference?.provider === "google-books" && <a className="personal-metadata-lookup" href={googleBookURL(reference.id)} target="_blank" rel="noreferrer">Google Books</a>}
    {(matches.length > 0 || reference?.provider === "google-books") && <img className="personal-metadata-attribution" src={googleAttribution} alt="Powered by Google" referrerPolicy="no-referrer" />}
  </>;
}
