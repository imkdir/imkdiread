import { useEffect, useRef, useState } from "react";
import { DEFAULT_CONVERSATION_ACCENT_COLOR } from "../services/appearance";
import { DEFAULT_QUOTE_CHAT_MODELS } from "../services/quoteConversationService";
import { readGeminiKey, storeGeminiKey, validateGeminiKey, setDefaultConversationModel } from "../services/conversationPreferences";
import { useDefaultConversationModel, useHasGeminiKey } from "../hooks/useConversationPreferences";
import { PanelBody, PanelButton, PanelFormField, PanelGroupedTable, PanelHeader, PanelIssue, PanelLayout, PanelNavButton, PanelSelectionMark, PanelTableCell } from "../ui/panel";
import { SidebarHeaderSlotContext } from "../ui/panel/sidebarSlot";
import { useAuth } from "./AuthContext";
import { usePersonalLibrary } from "./PersonalLibraryContext";
import { AppearanceColorPicker, PreferenceColorRow, PreferenceSection, PreferenceSwitch } from "./PreferenceControls";

export type ConversationPreferencePage = "root" | "accent" | "key" | "default";

function ConversationKeyPage({ accountId, onBack }: { accountId?: string; onBack: () => void }) {
  const [saved, setSaved] = useState(() => { try { return readGeminiKey(accountId) ?? ""; } catch { return ""; } });
  const [draft, setDraft] = useState(saved);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  async function save() {
    if (!accountId || pending.current || !draft.trim() || draft.trim() === saved) return;
    const key = draft.trim();
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError("");
    try {
      await validateGeminiKey(key, controller.signal);
      if (controller.signal.aborted) return;
      storeGeminiKey(accountId, key);
      setSaved(key);
      setDraft(key);
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : "Couldn’t save the key.");
    } finally {
      if (!controller.signal.aborted) { pending.current = null; setBusy(false); }
    }
  }
  function remove() {
    if (!accountId || pending.current) return;
    try { storeGeminiKey(accountId, null); setSaved(""); setDraft(""); setError(""); }
    catch { setError("Couldn’t remove the key from this browser."); }
  }
  const showRemove = Boolean(saved && (!draft.trim() || draft.trim() === saved));
  return <>
    <PanelHeader layout="search" title="Bring Your Own Key" leading={<PanelNavButton direction="back" aria-label="Back to Conversation Preferences" onClick={onBack} />} />
    {error && <PanelIssue message={error} onDismiss={() => setError("")} />}
    <PanelBody className="pref-page">
      <form className="pref-key-form" onSubmit={event => { event.preventDefault(); void save(); }}>
        <p className="pref-key-note">Your key is stored in this browser, not in your Plato account or server database. Plato forwards it securely to its conversation server for each request to Google. It is not encrypted at rest in browser storage; use a trusted device. Your Google project’s quota and billing apply. Google may use free-tier prompts and responses to improve its products.</p>
        <PanelFormField label="API Key">
          <input type="password" placeholder="Google Gemini API Key" aria-label="Google Gemini API Key" autoComplete="off" autoCapitalize="none" spellCheck={false} value={draft} disabled={busy || !accountId} onChange={event => { setDraft(event.target.value); setError(""); }} />
        </PanelFormField>
        {!accountId && <p role="status" className="pref-key-note">Sign in to use your own key in Conversations.</p>}
        <div className="pref-key-actions">
          <PanelButton variant="bordered" type={showRemove ? "button" : "submit"}
            disabled={busy || !accountId || (!showRemove && !draft.trim())}
            onClick={showRemove ? remove : undefined} loading={busy} className="pref-key-submit" aria-label={busy ? "Checking key" : showRemove ? "Remove" : "Save"}>
            {showRemove ? "Remove" : "Save"}
          </PanelButton>
        </div>
      </form>
    </PanelBody>
  </>;
}

function DefaultModelPage({ accountId, onBack }: { accountId?: string; onBack: () => void }) {
  const selected = useDefaultConversationModel(accountId);
  const usingUserKey = useHasGeminiKey(accountId);
  const [error, setError] = useState("");
  return <>
    <PanelHeader layout="search" title="Default Model" leading={<PanelNavButton direction="back" aria-label="Back to Conversation Preferences" onClick={onBack} />} />
    {error && <PanelIssue message={error} onDismiss={() => setError("")} />}
    <PanelBody className="pref-page">
      <PreferenceSection>
        <PanelGroupedTable>
          {DEFAULT_QUOTE_CHAT_MODELS.filter(model => !model.requires_user_key || usingUserKey).map(model => <PanelTableCell key={model.id} title={model.label} aria-pressed={selected === model.id} actions={selected === model.id ? <PanelSelectionMark /> : undefined} onClick={() => {
            try { setDefaultConversationModel(accountId, model.id); setError(""); }
            catch { setError("Couldn’t save the model preference in this browser."); }
          }} />)}
        </PanelGroupedTable>
      </PreferenceSection>
    </PanelBody>
  </>;
}

export function ConversationPreferences({ page, onSelect, onBack }: {
  page: ConversationPreferencePage;
  onSelect: (page: ConversationPreferencePage) => void;
  onBack: () => void;
}) {
  const { user } = useAuth();
  const { library, snapshot } = usePersonalLibrary();
  const preferredModel = useDefaultConversationModel(user?.id);
  const accentColor = snapshot.preferences.conversationAccentColor ?? DEFAULT_CONVERSATION_ACCENT_COLOR;
  const hideControls = snapshot.preferences.hideConversationControlsUntilHover !== false;

  // The enclosing bookmark may portal its own header to the rail. These
  // nested headers belong to the history sidebar, never to that outer slot.
  return <SidebarHeaderSlotContext.Provider value={null}>
    <PanelLayout key={page} className="conv-history__preferences">
      {page === "key" ? <ConversationKeyPage key={user?.id ?? "guest"} accountId={user?.id} onBack={onBack} />
        : page === "default" ? <DefaultModelPage accountId={user?.id} onBack={onBack} />
        : page === "accent" ? <AppearanceColorPicker title="Accent Color" parentTitle="Conversation Preferences" value={accentColor} onBack={onBack} onChange={hex => library.setConversationAccentColor(hex)} />
        : <>
          <PanelHeader layout="search" title="Preferences" leading={<PanelNavButton direction="back" aria-label="Back to Conversations" onClick={onBack} />} />
          <PanelBody className="pref-page">
            <PreferenceSection title="Interface">
              <PanelGroupedTable>
                <PreferenceColorRow title="Accent Color" value={accentColor} onClick={() => onSelect("accent")} />
                <PreferenceSwitch title="Hide controls until hover" checked={hideControls} onChange={value => library.setHideConversationControlsUntilHover(value)} />
              </PanelGroupedTable>
            </PreferenceSection>
            <PreferenceSection title="Models">
              <PanelGroupedTable>
                <PanelTableCell title="Bring Your Own Key" disclosure onClick={() => onSelect("key")} />
                <PanelTableCell title="Default Model" subtitle={DEFAULT_QUOTE_CHAT_MODELS.find(model => model.id === preferredModel)?.short_label} disclosure onClick={() => onSelect("default")} />
              </PanelGroupedTable>
            </PreferenceSection>
          </PanelBody>
        </>}
    </PanelLayout>
  </SidebarHeaderSlotContext.Provider>;
}
