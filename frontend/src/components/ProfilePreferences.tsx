import { useState } from "react";
import { DEFAULT_PDF_HIGHLIGHT_COLOR } from "../services/appearance";
import { normalizeReadingGuideAppearance, normalizeReaderLayout, normalizeReaderSideButton, type PdfViewerEngine, type ReaderLayoutMode, type ReaderSideButtonMode } from "../services/personalLibrary";
import {
  PanelBody,
  PanelButton,
  PanelGroupedTable,
  PanelHeader,
  PanelIssue,
  SkeletonStatus,
  PanelNavButton,
  PanelSelectionMark,
  PanelStepper,
  PanelSurface,
  PanelSwitch,
  PanelTableCell,
  usePanelRowReorder,
} from "../ui/panel";
import { usePersonalLibrary } from "./PersonalLibraryContext";
import { onlineSources, orderedDictionarySources, dictionarySourceEnabled, type DictionarySource } from "../services/dictionarySources";
import { useDictionaryCatalogue } from "../hooks/useDictionaryCatalogue";
import { usePersonalImage } from "../hooks/usePersonalImage";
import { AppIcon } from "../ui/icon";
import { useAuth } from "./AuthContext";
import { AppearanceColorPicker, PreferenceColorRow, PreferenceSection, PreferenceSwitch } from "./PreferenceControls";

const preferencePages = ["Appearance", "Dictionaries", "Reader", "Quotes"] as const;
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

export function ProfilePreferences({ onBack, onClose, initialPage = null }: { onBack: () => void; onClose: () => void; initialPage?: PreferencePage | null }) {
  const { library, snapshot } = usePersonalLibrary();
  const [page, setPage] = useState<PreferencePage | null>(initialPage);
  const dictionaries = useInstalledDictionaries(page === "Dictionaries");
  const [colorTarget, setColorTarget] = useState<"pdfHighlight" | null>(null);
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

  if (colorTarget === "pdfHighlight") {
    return (
      <PanelSurface>
        <AppearanceColorPicker
          key="pdfHighlight"
          title="Highlight Color"
          parentTitle="Reader"
          value={pdfHighlightColor}
          onBack={() => setColorTarget(null)}
          onChange={(hex) => library.setPdfHighlightColor(hex)}
        />
      </PanelSurface>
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
