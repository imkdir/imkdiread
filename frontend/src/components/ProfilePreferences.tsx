import { useEffect, useRef, useState, type ChangeEvent, type ReactNode } from "react";
import {
  APPEARANCE_COLOR_PRESETS,
  PDF_HIGHLIGHT_COLOR_PRESETS,
  DEFAULT_CONVERSATION_ACCENT_COLOR,
  DEFAULT_PDF_HIGHLIGHT_COLOR,
  describeAppearanceColor,
  normalizeHexColor,
} from "../services/appearance";
import { normalizeReadingGuideAppearance, normalizeReaderLayout, normalizeReaderSideButton, type PdfViewerEngine, type ReaderLayoutMode, type ReaderSideButtonMode } from "../services/personalLibrary";
import {
  PanelBody,
  PanelButton,
  PanelFormField,
  PanelGroupedTable,
  PanelHeader,
  PanelIssue,
  SkeletonStatus,
  PanelNavButton,
  PanelSelectionMark,
  PanelSection,
  PanelSectionHeader,
  PanelStepper,
  PanelSurface,
  PanelSwitch,
  PanelTableCell,
  usePanelRowReorder,
} from "../ui/panel";
import { usePersonalLibrary } from "./PersonalLibraryContext";
import "./ProfilePreferences.css";
import { onlineSources, orderedDictionarySources, dictionarySourceEnabled, type DictionarySource } from "../services/dictionarySources";
import { useDictionaryCatalogue } from "../hooks/useDictionaryCatalogue";
import { usePersonalImage } from "../hooks/usePersonalImage";
import { AppIcon } from "../ui/icon";
import { useAuth } from "./AuthContext";
import { DEFAULT_QUOTE_CHAT_MODELS } from "../services/quoteConversationService";
import { readGeminiKey, storeGeminiKey, validateGeminiKey, setDefaultConversationModel } from "../services/conversationPreferences";
import { useDefaultConversationModel, useHasGeminiKey } from "../hooks/useConversationPreferences";

type AppearanceTarget = "pdfHighlight" | "conversationAccent";

const preferencePages = ["Appearance", "Conversations", "Dictionaries", "Reader", "Quotes"] as const;
type PreferencePage = typeof preferencePages[number] | "Reading Guide";
const READER_LAYOUT_OPTIONS: ReadonlyArray<{ value: ReaderLayoutMode; title: string }> = [
  { value: "continuous", title: "Continuous Scroll" },
  { value: "single", title: "Single Page" },
  { value: "double", title: "Double Page" },
];
const SIDE_BUTTON_OPTIONS: ReadonlyArray<{ value: ReaderSideButtonMode; title: string; subtitle: string }> = [
  { value: "lower-next", title: "Default", subtitle: "Press upper button to previous page" },
  { value: "upper-next", title: "Inverted", subtitle: "Press upper button to next page" },
];

const PDF_VIEWER_OPTIONS: ReadonlyArray<{
  value: PdfViewerEngine;
  title: string;
  subtitle: string;
}> = [
  {
    value: "pdfjs",
    title: "Enhanced",
    subtitle: "Unlock seamless quote capture and more.",
  },
  {
    value: "builtin",
    title: "Browser default",
    subtitle: "View PDFs with basic browser controls.",
  },
];

function PreferenceSection({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <PanelSection aria-label={title}>
      {title && <PanelSectionHeader title={title} />}
      {children}
    </PanelSection>
  );
}

function AppearanceColorPicker({
  title,
  parentTitle,
  value,
  onBack,
  onChange,
}: {
  title: string;
  parentTitle: PreferencePage;
  value: string;
  onBack: () => void;
  onChange: (hex: string) => void;
}) {
  const [customColor, setCustomColor] = useState<string>(value);
  const [hexDraft, setHexDraft] = useState<string>(value.slice(1).toUpperCase());
  const presets = parentTitle === "Reader" ? PDF_HIGHLIGHT_COLOR_PRESETS : APPEARANCE_COLOR_PRESETS;
  const matchedPreset = presets.find((preset) => preset.hex === value);
  const isCustomSelected = !matchedPreset;

  function handleColorWellChange(event: ChangeEvent<HTMLInputElement>) {
    const normalized = normalizeHexColor(event.target.value);
    if (!normalized) return;
    setCustomColor(normalized);
    setHexDraft(normalized.slice(1).toUpperCase());
    onChange(normalized);
  }

  function handleHexInputChange(event: ChangeEvent<HTMLInputElement>) {
    const cleaned = event.target.value
      .replace(/^#/, "")
      .replace(/[^0-9a-fA-F]/g, "")
      .slice(0, 6);
    setHexDraft(cleaned);
    if (cleaned.length === 6) {
      const normalized = normalizeHexColor(cleaned);
      if (normalized) {
        setCustomColor(normalized);
        onChange(normalized);
      }
    }
  }

  function handleHexBlur() {
    setHexDraft(customColor.slice(1).toUpperCase());
  }

  return (
    <PanelSurface>
      <PanelHeader
        leading={
          <PanelNavButton
            direction="back"
            aria-label={`Back to ${parentTitle}`}
            title="Back"
            onClick={onBack}
          />
        }
        title={title}
      />
      <PanelBody className="pref-page">
        <PreferenceSection>
          <PanelGroupedTable>
            {presets.map((preset) => {
              const selected = matchedPreset?.id === preset.id;
              return (
                <PanelTableCell
                  key={preset.id}
                  layout="inline"
                  icon={
                    <span
                      className="pref-color-dot"
                      style={{ backgroundColor: preset.hex }}
                      aria-hidden="true"
                    />
                  }
                  title={preset.label}
                  aria-pressed={selected}
                  actions={selected ? <PanelSelectionMark /> : undefined}
                  onClick={() => onChange(preset.hex)}
                />
              );
            })}
            {parentTitle !== "Reader" && (
              <PanelTableCell
                layout="inline"
                className="pref-custom-row"
                icon={
                  <label
                    className="pref-color-well"
                    style={{ backgroundColor: customColor }}
                    title="Custom color"
                  >
                    <input
                      type="color"
                      className="pref-color-well__input"
                      aria-label={`Custom ${title} color`}
                      value={customColor}
                      onChange={handleColorWellChange}
                    />
                  </label>
                }
                title="Custom"
                actions={
                  <div className="pref-custom-row__trailing">
                    <label className="pref-hex-field">
                      <span className="pref-hex-field__prefix" aria-hidden="true">#</span>
                      <input
                        type="text"
                      className="pref-hex-field__input"
                      aria-label={`Custom ${title} hex`}
                      spellCheck={false}
                      autoComplete="off"
                      maxLength={7}
                      value={hexDraft}
                      onChange={handleHexInputChange}
                      onBlur={handleHexBlur}
                    />
                  </label>
                  {isCustomSelected && <PanelSelectionMark />}
                  </div>
                }
              />
            )}
          </PanelGroupedTable>
        </PreferenceSection>
      </PanelBody>
    </PanelSurface>
  );
}

function DictionarySourceIcon({ source }: { source: DictionarySource }) {
  const image = usePersonalImage(source.iconUrl || undefined);
  const icon = onlineSources.find(({ id }) => id === source.id)?.icon || image;
  return icon ? <img className="pref-dictionary-icon" src={icon} alt="" /> : <AppIcon name="dictionary" size={20} />;
}

function useInstalledDictionaries(enabled: boolean) {
  const { scope } = useAuth();
  const catalogue = useDictionaryCatalogue(scope, enabled, false);
  return { ...catalogue, error: Boolean(catalogue.error) };
}

function DictionarySearchSources({ installed }: { installed: DictionarySource[] | null }) {
  const { library, snapshot } = usePersonalLibrary();
  const prefs = snapshot.preferences.dictionarySearchSources ?? [];
  const sources = orderedDictionarySources<DictionarySource>([...(installed ?? []), ...onlineSources], prefs);
  function saveOrder(ids: string[], toggled?: string) {
    const next = ids.map(id => ({ id, enabled: toggled === id ? !dictionarySourceEnabled(id, prefs) : dictionarySourceEnabled(id, prefs) }));
    // Retain preferences for temporarily unavailable dictionaries.
    library.setDictionarySearchSources([...next, ...prefs.filter(({ id }) => !ids.includes(id))]);
  }
  const reorder = usePanelRowReorder(sources.map(({ id }) => id), ids => saveOrder(ids), installed === null);
  const byId = new Map(sources.map(source => [source.id, source]));
  const visibleSources = reorder.order.flatMap(id => { const source = byId.get(id); return source ? [source] : []; });
  return <PreferenceSection title="Search Sources">
    <div className="plato-reorder-table" {...reorder.containerProps}>
      <PanelGroupedTable>
        {visibleSources.map(source => {
          const checked = dictionarySourceEnabled(source.id, prefs);
          return <div key={source.id} data-reorder-id={source.id} data-dragging={reorder.dragged === source.id || undefined}>
            <PanelTableCell title={source.name} icon={<DictionarySourceIcon source={source} />} actions={<>
              <button type="button" className="plato-reorder-grip" title="Reorder" aria-label={`Reorder ${source.name}`}
                aria-keyshortcuts="ArrowUp ArrowDown" disabled={installed === null} {...reorder.gripProps(source.id)}>
                <AppIcon name="reorder" size={18} />
              </button>
              <PanelSwitch label={source.name} checked={checked}
                onToggle={() => { if (installed) saveOrder(sources.map(({ id }) => id), source.id); else library.setDictionarySearchSources(prefs.some(({ id }) => id === source.id) ? prefs.map(item => item.id === source.id ? { ...item, enabled: !checked } : item) : [...prefs, { id: source.id, enabled: !checked }]); }} />
            </>} />
          </div>;
        })}
      </PanelGroupedTable>
    </div>
    <span className="plato-reorder-announcement" role="status">{reorder.announcement}</span>
  </PreferenceSection>;
}

function PreferenceColorRow({ title, value, onClick }: { title: string; value: string; onClick: () => void }) {
  const preset = title === "Highlight Color" ? PDF_HIGHLIGHT_COLOR_PRESETS.find(item => item.hex === value) : undefined;
  return <PanelTableCell title={title}
    actions={<span className="pref-color-dot" style={{ backgroundColor: value }} role="img" aria-label={preset?.label ?? describeAppearanceColor(value)} />}
    onClick={onClick} />;
}

function PreferenceColorWell({ title, label, value, onChange }: { title: string; label: string; value: string; onChange: (value: string) => void }) {
  return <PanelTableCell title={title} actions={<label className="pref-color-well" style={{ backgroundColor: value }}>
    <input type="color" className="pref-color-well__input" aria-label={label} value={value} onChange={event => onChange(event.target.value)} />
  </label>} />;
}

function PreferenceOpacity({ label, value, max, onChange }: { label: string; value: number; max: number; onChange: (value: number) => void }) {
  const step = 0.05;
  const adjust = (delta: number) => onChange(Math.min(max, Math.max(0, Math.round((value + delta) * 100) / 100)));
  return <PanelTableCell title="Opacity" subtitle={value.toFixed(2)} actions={
    <PanelStepper label={label} decreaseLabel={`Decrease ${label.toLowerCase()}`} increaseLabel={`Increase ${label.toLowerCase()}`}
      canDecrease={value > 0} canIncrease={value < max} onDecrease={() => adjust(-step)} onIncrease={() => adjust(step)} />
  } />;
}

function PreferenceSwitch({ title, checked, onChange }: {
  title: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return <PanelTableCell layout="inline" title={title} switchChecked={checked}
    actions={<PanelSwitch checked={checked} decorative />}
    onClick={() => onChange(!checked)} />;
}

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
  return <PanelSurface>
    <PanelHeader title="Bring Your Own Key" leading={<PanelNavButton direction="back" aria-label="Back to Conversations" onClick={onBack} />} />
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
  </PanelSurface>;
}

function DefaultModelPage({ accountId, onBack }: { accountId?: string; onBack: () => void }) {
  const selected = useDefaultConversationModel(accountId);
  const usingUserKey = useHasGeminiKey(accountId);
  const [error, setError] = useState("");
  return <PanelSurface>
    <PanelHeader title="Default Model" leading={<PanelNavButton direction="back" aria-label="Back to Conversations" onClick={onBack} />} />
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
  </PanelSurface>;
}

export function ProfilePreferences({ onBack, onClose, initialPage = null }: { onBack: () => void; onClose: () => void; initialPage?: PreferencePage | null }) {
  const { library, snapshot } = usePersonalLibrary();
  const [page, setPage] = useState<PreferencePage | null>(initialPage);
  const dictionaries = useInstalledDictionaries(page === "Dictionaries");
  const { user } = useAuth();
  const preferredModel = useDefaultConversationModel(user?.id);
  const [modelPage, setModelPage] = useState<"key" | "default" | null>(null);
  const [colorTarget, setColorTarget] = useState<AppearanceTarget | null>(null);
  const hideConversationControls = snapshot.preferences.hideConversationControlsUntilHover !== false;
  const hideFocusControls = snapshot.preferences.hideFocusControlsUntilHover === true;
  const guide = normalizeReadingGuideAppearance(snapshot.preferences.readingGuideAppearance);
  const fontSize = snapshot.preferences.conversationFontSize ?? 16;
  const increaseContrast = snapshot.preferences.increaseContrast !== false;
  const reduceTransparency = snapshot.preferences.reduceTransparency !== false;
  const current = snapshot.preferences.pdfViewer ?? "pdfjs";
  const readerLayout = normalizeReaderLayout(snapshot.preferences.readerLayout);
  const sideButton = normalizeReaderSideButton(snapshot.preferences.readerSideButton);
  const usePreviewForSharedQuotes = snapshot.preferences.usePreviewForSharedQuotes === true;
  const shareQuoteOnSave = snapshot.preferences.shareQuoteOnSave === true;
  const pdfHighlightColor =
    snapshot.preferences.pdfHighlightColor ?? DEFAULT_PDF_HIGHLIGHT_COLOR;
  const conversationAccentColor =
    snapshot.preferences.conversationAccentColor ?? DEFAULT_CONVERSATION_ACCENT_COLOR;

  if (modelPage === "key") return <ConversationKeyPage key={user?.id ?? "guest"} accountId={user?.id} onBack={() => setModelPage(null)} />;
  if (modelPage === "default") return <DefaultModelPage accountId={user?.id} onBack={() => setModelPage(null)} />;

  if (colorTarget === "pdfHighlight") {
    return (
      <AppearanceColorPicker
        key="pdfHighlight"
        title="Highlight Color"
        parentTitle="Reader"
        value={pdfHighlightColor}
        onBack={() => setColorTarget(null)}
        onChange={(hex) => library.setPdfHighlightColor(hex)}
      />
    );
  }

  if (colorTarget === "conversationAccent") {
    return (
      <AppearanceColorPicker
        key="conversationAccent"
        title="Accent Color"
        parentTitle="Conversations"
        value={conversationAccentColor}
        onBack={() => setColorTarget(null)}
        onChange={(hex) => library.setConversationAccentColor(hex)}
      />
    );
  }

  return (
    <PanelSurface>
      <PanelHeader
        leading={
          <PanelNavButton
            direction="back"
            aria-label={page === "Reading Guide" ? "Back to Reader" : page ? "Back to Preferences" : "Back to Profile"}
            title="Back"
            onClick={page ? () => setPage(page === "Reading Guide" ? "Reader" : null) : onBack}
          />
        }
        title={page ?? "Preferences"}
      />
      {page === "Dictionaries" && dictionaries.error && <PanelIssue message="Couldn’t load installed dictionaries." action={<PanelButton variant="text" onClick={dictionaries.retry}>Retry</PanelButton>} dismissible={false} />}
      <PanelBody key={page ?? "root"} className="pref-page">
        {!page && <PreferenceSection>
          <PanelGroupedTable>
            {preferencePages.map(title => <PanelTableCell key={title} title={title} disclosure onClick={() => setPage(title)} />)}
          </PanelGroupedTable>
        </PreferenceSection>}
        {page === "Appearance" && (
          <PreferenceSection>
            <PanelGroupedTable>
              <PanelTableCell title="Text Size" subtitle={`${fontSize} px`} actions={
                <PanelStepper label="Conversation text size" decreaseLabel="Decrease text size" increaseLabel="Increase text size"
                  canDecrease={fontSize > 12} canIncrease={fontSize < 24}
                  onDecrease={() => library.setConversationFontSize(fontSize - 1)}
                  onIncrease={() => library.setConversationFontSize(fontSize + 1)} />
              } />
              <PreferenceSwitch title="Increase Contrast" checked={increaseContrast}
                onChange={value => library.setIncreaseContrast(value)} />
              <PreferenceSwitch title="Reduce Transparency" checked={reduceTransparency}
                onChange={value => library.setReduceTransparency(value)} />
            </PanelGroupedTable>
          </PreferenceSection>
        )}
        {page === "Conversations" && (<>
          <PreferenceSection title="Interface">
            <PanelGroupedTable>
              <PreferenceColorRow title="Accent Color" value={conversationAccentColor} onClick={() => setColorTarget("conversationAccent")} />
              <PreferenceSwitch title="Hide controls until hover" checked={hideConversationControls}
                onChange={value => library.setHideConversationControlsUntilHover(value)} />
            </PanelGroupedTable>
          </PreferenceSection>
          <PreferenceSection title="Models">
            <PanelGroupedTable>
              <PanelTableCell title="Bring Your Own Key" disclosure onClick={() => setModelPage("key")} />
              <PanelTableCell title="Default Model" subtitle={DEFAULT_QUOTE_CHAT_MODELS.find(model => model.id === preferredModel)?.short_label} disclosure onClick={() => setModelPage("default")} />
            </PanelGroupedTable>
          </PreferenceSection>
        </>)}
        {page === "Dictionaries" && (<>
          <PreferenceSection title="Search">
            <PanelGroupedTable>
              <PreferenceSwitch title="Clear Search Field" checked={snapshot.preferences.clearDictionarySearchOnOpen === true}
                onChange={value => library.setClearDictionarySearchOnOpen(value)} />
            </PanelGroupedTable>
          </PreferenceSection>
          {dictionaries.installed === null && !dictionaries.error && <SkeletonStatus label="Loading dictionaries" />}
          <DictionarySearchSources installed={dictionaries.installed} />
        </>)}
        {page === "Reading Guide" && (<>
          <PreferenceSection title="Controls">
            <PanelGroupedTable>
              <PreferenceSwitch title="Hide until hover" checked={hideFocusControls}
                onChange={value => library.setHideFocusControlsUntilHover(value)} />
            </PanelGroupedTable>
          </PreferenceSection>
          <PreferenceSection title="Mask">
            <PanelGroupedTable>
              <PreferenceColorWell title="Color" label="Mask color" value={guide.maskColor} onChange={maskColor => library.setReadingGuideAppearance({ maskColor })} />
              <PreferenceOpacity label="Mask opacity" value={guide.maskOpacity} max={1} onChange={maskOpacity => library.setReadingGuideAppearance({ maskOpacity })} />
            </PanelGroupedTable>
          </PreferenceSection>
          <PreferenceSection title="Strip">
            <PanelGroupedTable>
              <PreferenceColorWell title="Tint" label="Strip tint" value={guide.stripTint} onChange={stripTint => library.setReadingGuideAppearance({ stripTint })} />
              <PreferenceOpacity label="Strip opacity" value={guide.stripOpacity} max={0.5} onChange={stripOpacity => library.setReadingGuideAppearance({ stripOpacity })} />
            </PanelGroupedTable>
          </PreferenceSection>
        </>)}
        {page === "Reader" && (<>
          <PreferenceSection title="Layout">
            <PanelGroupedTable>
              {READER_LAYOUT_OPTIONS.map(({ value, title }) => <PanelTableCell key={value} title={title}
                aria-pressed={readerLayout === value} actions={readerLayout === value ? <PanelSelectionMark /> : undefined}
                onClick={() => library.setReaderLayout(value)} />)}
            </PanelGroupedTable>
          </PreferenceSection>
          {readerLayout === "continuous" ? <PreferenceSection>
            <PanelGroupedTable>
              <PanelTableCell title="Reading Guide" disclosure onClick={() => setPage("Reading Guide")} />
            </PanelGroupedTable>
          </PreferenceSection> : <PreferenceSection title="Controls">
            <PanelGroupedTable>
              {SIDE_BUTTON_OPTIONS.map(({ value, title, subtitle }) => <PanelTableCell key={value} layout="stack" title={title} subtitle={subtitle}
                aria-pressed={sideButton === value} actions={sideButton === value ? <PanelSelectionMark /> : undefined}
                onClick={() => library.setReaderSideButton(value)} />)}
            </PanelGroupedTable>
          </PreferenceSection>}
          <PreferenceSection title="Viewer">
            <PanelGroupedTable>
              {PDF_VIEWER_OPTIONS.map((option) => {
                const selected = current === option.value;
                return (
                  <PanelTableCell
                    key={option.value}
                    layout="stack"
                    title={option.title}
                    subtitle={option.subtitle}
                    aria-pressed={selected}
                    actions={selected ? <PanelSelectionMark /> : undefined}
                    onClick={() => { library.setPdfViewer(option.value); onClose(); }}
                  />
                );
              })}
            </PanelGroupedTable>
          </PreferenceSection>
          <PreferenceSection title="Accent">
            <PanelGroupedTable>
              <PreferenceColorRow title="Highlight Color" value={pdfHighlightColor} onClick={() => setColorTarget("pdfHighlight")} />
            </PanelGroupedTable>
          </PreferenceSection>
        </>)}
        {page === "Quotes" && (
          <PreferenceSection>
            <PanelGroupedTable>
              <PreferenceSwitch title="Share quote on save" checked={shareQuoteOnSave}
                onChange={value => library.setShareQuoteOnSave(value)} />
              <PreferenceSwitch title="Show Preview in quotes" checked={usePreviewForSharedQuotes}
                onChange={value => library.setUsePreviewForSharedQuotes(value)} />
            </PanelGroupedTable>
          </PreferenceSection>
        )}
      </PanelBody>
    </PanelSurface>
  );
}
