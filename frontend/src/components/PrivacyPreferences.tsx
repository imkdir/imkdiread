import { useState, useSyncExternalStore } from "react";
import type { AccountScope } from "../application/accountScope";
import { readSearchPermission, SEARCH_DISCLOSURES, subscribeSearchPrivacy, writeSearchPermission, type SearchCorpus, type SearchPermission } from "../services/searchPrivacy";
import { PanelBody, PanelHeader, PanelIssue, PanelNavButton, PanelSegmentedControl, PanelSurface } from "../ui/panel";
import { PreferenceSection } from "../ui/preferences/PreferenceControls";
import "./PrivacyPreferences.css";

const options = [
  { value: "ask", label: "Ask" },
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
    <PanelBody className="pref-page search-privacy">
      <p>Choose what Memory Palace can send to Gemini. These choices are saved for your account in this browser. Choosing Off uses keyword search and does not delete saved vectors or recall data already sent to Google. No content is sent until you submit a search.</p>
      {corpora.map(({ corpus, title }) => <CorpusPrivacy key={corpus} corpus={corpus} title={title} accountId={scope.accountId} onSelect={choose} />)}
    </PanelBody>
    {error && <PanelIssue key={error} message={error} onDismiss={() => setError("")} />}
  </PanelSurface>;
}

function CorpusPrivacy({ corpus, title, accountId, onSelect }: {
  corpus: SearchCorpus; title: string; accountId?: string; onSelect: (corpus: SearchCorpus, state: SearchPermission) => void;
}) {
  const permission = useSyncExternalStore(subscribeSearchPrivacy, () => readSearchPermission(accountId, corpus));
  return <PreferenceSection title={title}>
    <p>{SEARCH_DISCLOSURES[corpus]}</p>
    <PanelSegmentedControl options={options} value={permission} aria-label={`Gemini search permission for ${title.toLowerCase()}`}
      onChange={value => onSelect(corpus, value)} />
  </PreferenceSection>;
}
