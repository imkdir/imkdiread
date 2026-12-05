import { useState, type ChangeEvent } from "react";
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
            title="Back to Preferences"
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
              title="Choose custom color"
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

export function ProfilePreferences({ onBack, onClose }: { onBack: () => void; onClose: () => void }) {
  const { library, snapshot } = usePersonalLibrary();
  const [colorTarget, setColorTarget] = useState<AppearanceTarget | null>(null);
  const hideConversationControls = snapshot.preferences.hideConversationControlsUntilHover !== false;
  const hideFocusControls = snapshot.preferences.hideFocusControlsUntilHover === true;
  const fontSize = snapshot.preferences.conversationFontSize ?? 16;
  const current = snapshot.preferences.pdfViewer ?? "pdfjs";
  const usePreviewForSharedQuotes = snapshot.preferences.usePreviewForSharedQuotes === true;
  const openQuotesPanelOnSave = snapshot.preferences.openQuotesPanelOnSave !== false;
  const pdfHighlightColor =
    snapshot.preferences.pdfHighlightColor ?? DEFAULT_PDF_HIGHLIGHT_COLOR;
  const conversationAccentColor =
    snapshot.preferences.conversationAccentColor ?? DEFAULT_CONVERSATION_ACCENT_COLOR;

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
            title="Back to Profile"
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
            <PanelTableCell title="Font size" subtitle={`${fontSize} px`} actions={
              <div className="pref-font-stepper" role="group" aria-label="Conversation font size">
                <button type="button" aria-label="Decrease font size" disabled={fontSize <= 12} onClick={() => library.setConversationFontSize(fontSize - 1)}>−</button>
                <button type="button" aria-label="Increase font size" disabled={fontSize >= 24} onClick={() => library.setConversationFontSize(fontSize + 1)}>+</button>
              </div>
            } />
          </PanelGroupedTable>
        </PanelSection>
        <PanelSection aria-labelledby="preferences-conversations-title">
          <PanelSectionHeader titleId="preferences-conversations-title" title="Conversations" />
          <PanelGroupedTable>
            <PanelTableCell layout="inline" title="Hide controls until hover"
              aria-pressed={hideConversationControls}
              actions={<span className="pref-switch" data-checked={hideConversationControls} aria-hidden="true"><span className="pref-switch__thumb" /></span>}
              onClick={() => library.setHideConversationControlsUntilHover(!hideConversationControls)} />
          </PanelGroupedTable>
        </PanelSection>
        <PanelSection aria-labelledby="preferences-focus-title">
          <PanelSectionHeader titleId="preferences-focus-title" title="Focus Mode" />
          <PanelGroupedTable>
            <PanelTableCell layout="inline" title="Hide controls until hover"
              aria-pressed={hideFocusControls}
              actions={<span className="pref-switch" data-checked={hideFocusControls} aria-hidden="true"><span className="pref-switch__thumb" /></span>}
              onClick={() => library.setHideFocusControlsUntilHover(!hideFocusControls)} />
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
            <PanelTableCell
              layout="inline"
              title="Open quotes panel on save"
              aria-pressed={openQuotesPanelOnSave}
              actions={
                <span
                  className="pref-switch"
                  data-checked={openQuotesPanelOnSave}
                  aria-hidden="true"
                >
                  <span className="pref-switch__thumb" />
                </span>
              }
              onClick={() => library.setOpenQuotesPanelOnSave(!openQuotesPanelOnSave)}
            />
            <PanelTableCell layout="inline" title="Use preview for shared quotes"
              aria-pressed={usePreviewForSharedQuotes}
              actions={<span className="pref-switch" data-checked={usePreviewForSharedQuotes} aria-hidden="true"><span className="pref-switch__thumb" /></span>}
              onClick={() => library.setUsePreviewForSharedQuotes(!usePreviewForSharedQuotes)} />
          </PanelGroupedTable>
        </PanelSection>
      </PanelBody>
    </PanelSurface>
  );
}
