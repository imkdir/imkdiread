import type { ReactNode } from "react";
import { APPEARANCE_COLOR_PRESETS, describeAppearanceColor } from "../services/appearance";
import { PanelBody, PanelButton, PanelGroupedTable, PanelHeader, PanelNavButton, PanelSelectionMark, PanelSection, PanelSectionHeader, PanelSwitch, PanelTableCell } from "../ui/panel";
import "./PreferenceControls.css";

export function PreferenceToggle({ title, open, onToggle }: { title: string; open: boolean; onToggle: () => void }) {
  return <PanelButton className="pref-toggle" variant="icon" bordered icon="settings" aria-label={title} title={title}
    aria-pressed={open} onClick={onToggle} />;
}

export function PreferenceSection({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <PanelSection aria-label={title}>
      {title && <PanelSectionHeader title={title} />}
      {children}
    </PanelSection>
  );
}

export function AppearanceColorPicker({
  title,
  parentTitle,
  value,
  onBack,
  onChange,
}: {
  title: string;
  parentTitle: string;
  value: string;
  onBack: () => void;
  onChange: (hex: string) => void;
}) {
  return (
    <>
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
      <AppearanceColorPickerBody value={value} onChange={onChange} />
    </>
  );
}

export function AppearanceColorPickerBody({ value, onChange }: { value: string; onChange: (hex: string) => void }) {
  const presets = APPEARANCE_COLOR_PRESETS;
  const matchedPreset = presets.find((preset) => preset.hex === value);
  return (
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
        </PanelGroupedTable>
      </PreferenceSection>
    </PanelBody>
  );
}

export function PreferenceColorRow({ title, value, onClick }: { title: string; value: string; onClick: () => void }) {
  return <PanelTableCell title={title}
    actions={<span className="pref-color-dot" style={{ backgroundColor: value }} role="img" aria-label={describeAppearanceColor(value)} />}
    onClick={onClick} />;
}

export function PreferenceSwitch({ title, checked, onChange }: {
  title: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return <PanelTableCell layout="inline" title={title} switchChecked={checked}
    actions={<PanelSwitch checked={checked} decorative />}
    onClick={() => onChange(!checked)} />;
}
