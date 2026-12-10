import type { ReactNode } from "react";
import { PanelButton, PanelHeader, PanelNavButton } from "../panel";

/** Presentation only. Callers retain their own form submission and mutation authority. */
export function EditorHeader({ title, saving, onBack, backLabel = "Back", saveLabel = "Save", saveDisabled = false, readOnly = false }: {
  title: ReactNode;
  saving: boolean;
  onBack?: () => void;
  backLabel?: string;
  saveLabel?: string;
  saveDisabled?: boolean;
  readOnly?: boolean;
}) {
  return <PanelHeader title={title}
    leading={onBack && <PanelNavButton direction="back" aria-label={backLabel} disabled={saving} onClick={onBack} />}
    trailing={!readOnly && <PanelNavButton direction="save" type="submit" loading={saving}
      aria-label={saveLabel} disabled={saving || saveDisabled} />} />;
}

/** A controlled two-step icon action. The feature owns the armed row identity and removal. */
export function EditorRemovalButton({ label, armed, available = true, disabled = false, className, onArm, onBlurDisarm, onEscapeDisarm, onConfirm }: {
  label: string;
  armed: boolean;
  available?: boolean;
  disabled?: boolean;
  className?: string;
  onArm: () => void;
  onBlurDisarm: () => void;
  onEscapeDisarm: () => void;
  onConfirm: () => void;
}) {
  const confirming = available && armed;
  return <PanelButton variant="icon" icon={confirming ? "minus-circle-fill" : "minus-circle"} size="sm" iconSize={20}
    className={[className, confirming && "is-armed"].filter(Boolean).join(" ")} tone={confirming ? "danger" : "default"}
    aria-label={!available ? `Cannot remove ${label}` : confirming ? `Confirm removal of ${label}` : `Remove ${label}`}
    aria-pressed={confirming} title={!available ? "Removal unavailable" : confirming ? "Confirm removal" : "Remove"}
    disabled={disabled || !available} onBlur={onBlurDisarm}
    onKeyDown={event => {
      if (event.key !== "Escape" || !confirming) return;
      event.preventDefault();
      event.stopPropagation();
      onEscapeDisarm();
    }}
    onClick={() => { if (!available) return; if (confirming) onConfirm(); else onArm(); }} />;
}
