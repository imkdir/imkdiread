import type { ReactNode } from "react";
import "./QuotePreviewControls.css";

export function QuotePresetStrip<T>({ label, presets, identity, name, selected, disabled, onSelect, sample }: {
  label: string; presets: readonly T[]; identity: (preset: T) => string; name: (preset: T) => string;
  selected: (preset: T) => boolean; disabled?: boolean; onSelect: (preset: T) => void; sample: (preset: T) => ReactNode;
}) {
  return <div className="quote-preview-effects__presets" role="group" aria-label={label}>
    {presets.map(preset => <button key={identity(preset)} type="button" disabled={disabled}
      aria-pressed={selected(preset)} onClick={() => onSelect(preset)}>
      {sample(preset)}<span>{name(preset)}</span>
    </button>)}
  </div>;
}
