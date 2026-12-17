import { useState, useSyncExternalStore } from "react";
import type { AccountScope } from "../application/accountScope";
import { readSearchPermission, subscribeSearchPrivacy, writeSearchPermission, type SearchCorpus, type SearchPermission } from "../services/searchPrivacy";
import { PanelBody, PanelGroupedTable, PanelHeader, PanelIssue, PanelNavButton, PanelSelectionMark, PanelSurface, PanelTableCell } from "../ui/panel";
import { PreferenceSection } from "../ui/preferences/PreferenceControls";
import "./PrivacyPreferences.css";

const options = [
  { value: "ask", label: "Ask first" },
  { value: "allow", label: "Allow" },
  { value: "off", label: "Off" },
] as const;
const corpora = [
  { corpus: "quotes", title: "Saved quotes" },
  { corpus: "conversations", title: "Past conversations" },
] as const;

export function PrivacyPreferences({ scope, onBack }: { scope: AccountScope; onBack: () => void }) {
  const [error, setError] = useState("");
  function choose(corpus: SearchCorpus, value: SearchPermission) {
    try {
      writeSearchPermission(scope, corpus, value);
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Couldn’t change search privacy.");
    }
  }
  return <PanelSurface>
    <PanelHeader title="Privacy" leading={<PanelNavButton aria-label="Back to Profile" title="Back" onClick={onBack} />} />
    <PanelBody gap="md" className="pref-page">
      {corpora.map(({ corpus, title }) => <CorpusPrivacy key={corpus} corpus={corpus} title={title} accountId={scope.accountId} onSelect={choose} />)}
      <p className="search-privacy__footnote">
        When a search needs Gemini, Google receives your query and up to 2,000 UTF-8 bytes of each unindexed quote or message you’ve allowed,
        including private text and inline excerpts, but not attached files. Plato stores the resulting vectors. Gemini quota and charges may apply.
        Off uses keywords for that section and stops sending its text. It doesn’t delete saved vectors or recall data already sent.
        Choices are saved for your account in this browser.
      </p>
    </PanelBody>
    {error && <PanelIssue key={error} message={error} onDismiss={() => setError("")} />}
  </PanelSurface>;
}

function CorpusPrivacy({ corpus, title, accountId, onSelect }: {
  corpus: SearchCorpus; title: string; accountId?: string; onSelect: (corpus: SearchCorpus, state: SearchPermission) => void;
}) {
  const permission = useSyncExternalStore(subscribeSearchPrivacy, () => readSearchPermission(accountId, corpus));
  return <PreferenceSection title={title}>
    <PanelGroupedTable>
      {options.map(({ value, label }) => <PanelTableCell key={value} title={label} aria-pressed={permission === value}
        actions={permission === value ? <PanelSelectionMark /> : undefined} onClick={() => onSelect(corpus, value)} />)}
    </PanelGroupedTable>
  </PreferenceSection>;
}
