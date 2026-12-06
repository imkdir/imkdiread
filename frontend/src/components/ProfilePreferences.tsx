import { useEffect, useState, type ChangeEvent } from "react";
import {
  APPEARANCE_COLOR_PRESETS,
  DEFAULT_CONVERSATION_ACCENT_COLOR,
  DEFAULT_PDF_HIGHLIGHT_COLOR,
  describeAppearanceColor,
  findAppearancePreset,
  normalizeHexColor,
} from "../services/appearance";
import type { PdfViewerEngine } from "../services/personalLibrary";
import {
  PanelBody,
  PanelGroupedTable,
  PanelHeader,
  PanelNavButton,
  PanelSection,
  PanelSectionHeader,
  PanelSelectionMark,
  PanelSurface,
  PanelTableCell,
} from "../ui/panel";
import { usePersonalLibrary } from "./PersonalLibraryContext";
import "./ProfilePreferences.css";
import { onlineSources, orderedDictionarySources, dictionarySourceEnabled, type DictionarySource } from "../services/dictionarySources";
import { request } from "../utils/APIClient";
import { readJsonSafe } from "../utils/apiResponse";
import { usePersonalImage } from "../hooks/usePersonalImage";
import { AppIcon } from "./AppIcon";

type AppearanceTarget = "pdfHighlight" | "conversationAccent";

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

function AppearanceColorPicker({
  title,
  value,
  onBack,
  onChange,
}: {
  title: string;
  value: string;
  onBack: () => void;
  onChange: (hex: string) => void;
}) {
  const [customColor, setCustomColor] = useState<string>(value);
  const [hexDraft, setHexDraft] = useState<string>(value.slice(1).toUpperCase());
  const matchedPreset = findAppearancePreset(value);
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
            aria-label="Back to Preferences"
            title="Back"
            onClick={onBack}
          />
        }
        title={title}
      />
      <PanelBody>
        <PanelGroupedTable>
          {APPEARANCE_COLOR_PRESETS.map((preset) => {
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
          <div className="plato-table-cell plato-table-cell--inline pref-custom-row">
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
            <span className="plato-table-cell__title">Custom</span>
            <div className="plato-table-cell__trailing pref-custom-row__trailing">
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
          </div>
        </PanelGroupedTable>
      </PanelBody>
    </PanelSurface>
  );
}

function DictionarySourceIcon({ source }: { source: DictionarySource }) {
  const image = usePersonalImage(source.iconUrl || undefined);
  const icon = onlineSources.find(({ id }) => id === source.id)?.icon || image;
  return icon ? <img className="pref-dictionary-icon" src={icon} alt="" /> : <AppIcon name="dictionary" size={20} />;
}

function ManageSearchSources({ onBack }: { onBack: () => void }) {
  const { library, snapshot } = usePersonalLibrary();
  const [installed, setInstalled] = useState<DictionarySource[] | null>(null);
  const [error, setError] = useState(false);
  const [dragged, setDragged] = useState<string | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    void request("/api/dictionaries", { signal: controller.signal }).then(async response => {
      const data = await readJsonSafe<{ dictionaries: DictionarySource[] }>(response);
      if (controller.signal.aborted) return;
      if (!response.ok || !Array.isArray(data?.dictionaries)) throw new Error("Dictionary catalogue unavailable");
      setInstalled(data.dictionaries);
    }).catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, []);
  const prefs = snapshot.preferences.dictionarySearchSources ?? [];
  const sources = orderedDictionarySources<DictionarySource>([...(installed ?? []), ...onlineSources], prefs);
  function saveOrder(ids: string[], toggled?: string) {
    const next = ids.map(id => ({ id, enabled: toggled === id ? !dictionarySourceEnabled(id, prefs) : dictionarySourceEnabled(id, prefs) }));
    // Retain preferences for temporarily unavailable dictionaries.
    library.setDictionarySearchSources([...next, ...prefs.filter(({ id }) => !ids.includes(id))]);
  }
  function move(id: string, target: string) {
    const ids = sources.map(source => source.id);
    const from = ids.indexOf(id), to = ids.indexOf(target);
    if (from < 0 || to < 0 || from === to) return;
    ids.splice(from, 1); ids.splice(to, 0, id);
    saveOrder(ids);
  }
  return <PanelSurface>
    <PanelHeader leading={<PanelNavButton direction="back" aria-label="Back to Preferences" onClick={onBack} />} title="Search Sources" />
    <PanelBody>
      <PanelGroupedTable>
        {sources.map((source, index) => {
          const checked = dictionarySourceEnabled(source.id, prefs);
          return <div key={source.id} className="pref-dictionary-row" data-dragging={dragged === source.id || undefined}
            draggable={installed !== null} onDragStart={event => { event.dataTransfer.setData("text/plain", source.id); event.dataTransfer.effectAllowed = "move"; setDragged(source.id); }}
            onDragEnd={() => setDragged(null)} onDragOver={event => { if (dragged) { event.preventDefault(); event.dataTransfer.dropEffect = "move"; } }}
            onDrop={event => { event.preventDefault(); if (dragged) move(dragged, source.id); setDragged(null); }}>
            <PanelTableCell title={source.name} icon={<DictionarySourceIcon source={source} />} actions={<>
              <div className="pref-dictionary-reorder" role="group" aria-label={`Reorder ${source.name}`}>
                <button type="button" aria-label={`Move ${source.name} up`} disabled={!installed || index === 0} onClick={() => move(source.id, sources[index - 1].id)}>↑</button>
                <button type="button" aria-label={`Move ${source.name} down`} disabled={!installed || index === sources.length - 1} onClick={() => move(source.id, sources[index + 1].id)}>↓</button>
              </div>
              <button className="pref-switch" type="button" role="switch" aria-label={source.name} aria-checked={checked} data-checked={checked}
                onClick={() => { if (installed) saveOrder(sources.map(({ id }) => id), source.id); else library.setDictionarySearchSources(prefs.some(({ id }) => id === source.id) ? prefs.map(item => item.id === source.id ? { ...item, enabled: !checked } : item) : [...prefs, { id: source.id, enabled: !checked }]); }}><span className="pref-switch__thumb" /></button>
            </>} />
          </div>;
        })}
      </PanelGroupedTable>
      {installed === null && <p role="status">{error ? "Couldn’t load installed dictionaries." : "Loading dictionaries…"}</p>}
    </PanelBody>
  </PanelSurface>;
}

function PreferenceSwitch({ title, checked, onChange }: {
  title: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return <PanelTableCell layout="inline" title={title} switchChecked={checked}
    actions={<span className="pref-switch" data-checked={checked} aria-hidden="true"><span className="pref-switch__thumb" /></span>}
    onClick={() => onChange(!checked)} />;
}

export function ProfilePreferences({ onBack, onClose }: { onBack: () => void; onClose: () => void }) {
  const { library, snapshot } = usePersonalLibrary();
  const [manageDictionaries, setManageDictionaries] = useState(false);
  const [colorTarget, setColorTarget] = useState<AppearanceTarget | null>(null);
  const hideConversationControls = snapshot.preferences.hideConversationControlsUntilHover !== false;
  const hideFocusControls = snapshot.preferences.hideFocusControlsUntilHover === true;
  const fontSize = snapshot.preferences.conversationFontSize ?? 16;
  const increaseContrast = snapshot.preferences.increaseContrast !== false;
  const reduceTransparency = snapshot.preferences.reduceTransparency !== false;
  const current = snapshot.preferences.pdfViewer ?? "pdfjs";
  const usePreviewForSharedQuotes = snapshot.preferences.usePreviewForSharedQuotes === true;
  const openQuotesPanelOnSave = snapshot.preferences.openQuotesPanelOnSave !== false;
  const pdfHighlightColor =
    snapshot.preferences.pdfHighlightColor ?? DEFAULT_PDF_HIGHLIGHT_COLOR;
  const conversationAccentColor =
    snapshot.preferences.conversationAccentColor ?? DEFAULT_CONVERSATION_ACCENT_COLOR;

  if (manageDictionaries) return <ManageSearchSources onBack={() => setManageDictionaries(false)} />;

  if (colorTarget === "pdfHighlight") {
    return (
      <AppearanceColorPicker
        key="pdfHighlight"
        title="PDF Highlight"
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
        title="Conversation Accent"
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
            aria-label="Back to Profile"
            title="Back"
            onClick={onBack}
          />
        }
        title="Preferences"
      />
      <PanelBody>
        <PanelSection aria-labelledby="preferences-appearance-title">
          <PanelSectionHeader titleId="preferences-appearance-title" title="Appearance" />
          <PanelGroupedTable>
            <PanelTableCell
              layout="inline"
              title="PDF Highlight"
              subtitle={
                <span
                  className="pref-color-dot"
                  style={{ backgroundColor: pdfHighlightColor }}
                  aria-hidden="true"
                />
              }
              subtitleLabel={describeAppearanceColor(pdfHighlightColor)}
              onClick={() => setColorTarget("pdfHighlight")}
            />
            <PanelTableCell
              layout="inline"
              title="Conversation Accent"
              subtitle={
                <span
                  className="pref-color-dot"
                  style={{ backgroundColor: conversationAccentColor }}
                  aria-hidden="true"
                />
              }
              subtitleLabel={describeAppearanceColor(conversationAccentColor)}
              onClick={() => setColorTarget("conversationAccent")}
            />
            <PanelTableCell title="Text Size" subtitle={`${fontSize} px`} actions={
              <div className="pref-font-stepper" role="group" aria-label="Conversation text size">
                <button type="button" aria-label="Decrease text size" disabled={fontSize <= 12} onClick={() => library.setConversationFontSize(fontSize - 1)}>−</button>
                <button type="button" aria-label="Increase text size" disabled={fontSize >= 24} onClick={() => library.setConversationFontSize(fontSize + 1)}>+</button>
              </div>
            } />
            <PreferenceSwitch title="Increase Contrast" checked={increaseContrast}
              onChange={value => library.setIncreaseContrast(value)} />
            <PreferenceSwitch title="Reduce Transparency" checked={reduceTransparency}
              onChange={value => library.setReduceTransparency(value)} />
          </PanelGroupedTable>
        </PanelSection>
        <PanelSection aria-labelledby="preferences-conversations-title">
          <PanelSectionHeader titleId="preferences-conversations-title" title="Conversations" />
          <PanelGroupedTable>
            <PreferenceSwitch title="Hide controls until hover" checked={hideConversationControls}
              onChange={value => library.setHideConversationControlsUntilHover(value)} />
          </PanelGroupedTable>
        </PanelSection>
        <PanelSection aria-labelledby="preferences-dictionaries-title">
          <PanelSectionHeader titleId="preferences-dictionaries-title" title="Dictionaries" />
          <PanelGroupedTable>
            <PreferenceSwitch title="Clear Search Field" checked={snapshot.preferences.clearDictionarySearchOnOpen === true}
              onChange={value => library.setClearDictionarySearchOnOpen(value)} />
            <PanelTableCell title="Manage Search Sources" disclosure onClick={() => setManageDictionaries(true)} />
          </PanelGroupedTable>
        </PanelSection>
        <PanelSection aria-labelledby="preferences-focus-title">
          <PanelSectionHeader titleId="preferences-focus-title" title="Focus Mode" />
          <PanelGroupedTable>
            <PreferenceSwitch title="Hide controls until hover" checked={hideFocusControls}
              onChange={value => library.setHideFocusControlsUntilHover(value)} />
          </PanelGroupedTable>
        </PanelSection>
        <PanelSection aria-labelledby="preferences-pdf-viewer-title">
          <PanelSectionHeader titleId="preferences-pdf-viewer-title" title="PDF Viewer" />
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
        </PanelSection>
        <PanelSection aria-labelledby="preferences-quotes-title">
          <PanelSectionHeader titleId="preferences-quotes-title" title="Quotes" />
          <PanelGroupedTable>
            <PreferenceSwitch title="Open quotes panel on save" checked={openQuotesPanelOnSave}
              onChange={value => library.setOpenQuotesPanelOnSave(value)} />
            <PreferenceSwitch title="Use PDF preview in quotes" checked={usePreviewForSharedQuotes}
              onChange={value => library.setUsePreviewForSharedQuotes(value)} />
          </PanelGroupedTable>
        </PanelSection>
      </PanelBody>
    </PanelSurface>
  );
}
