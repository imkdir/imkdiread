import { useState } from "react";

const colors = [
  { id: "red", hex: "#d63b3b" },
  { id: "orange", hex: "#e88b36" },
  { id: "yellow", hex: "#e6c43b" },
  { id: "green", hex: "#48aa58" },
  { id: "blue", hex: "#438ddd" },
  { id: "purple", hex: "#8963c9" },
  { id: "pink", hex: "#d9619b" },
] as const;

const presets = [
  { id: "spotlight", name: "Spotlight", opacity: 30 },
  { id: "fade", name: "Fade", opacity: 80 },
  { id: "erase", name: "Erase", opacity: 100 },
  { id: "redact", name: "Redacted", opacity: 70 },
  { id: "underline", name: "Underline", opacity: 100, color: "red", size: 0.85 },
  { id: "marker", name: "Marker", opacity: 20, color: "green", size: 100 },
] as const;

function styleFor(effect: string, opacity: number, color?: string, size?: number) {
  return [effect, opacity, color, size].filter(value => value !== undefined).join("-");
}

function AnnotationSizeField({ marker, value, disabled, onChange }: {
  marker: boolean;
  value: number;
  disabled?: boolean;
  onChange: (size: number) => void;
}) {
  // Permit empty/intermediate numeric input while editing, without submitting
  // invalid values to the debounced renderer or altering the reserved row.
  const [draft, setDraft] = useState<string>();
  const min = marker ? 25 : 0.25;
  const max = marker ? 150 : 4;
  return <label className="quote-preview-effects__size">
    <span>{marker ? "Strip height" : "Thickness"}</span>
    <input type="number" min={min} max={max} step={marker ? 5 : 0.05}
      value={draft ?? value} disabled={disabled}
      onChange={event => {
        const raw = event.target.value;
        setDraft(raw);
        const number = event.target.valueAsNumber;
        if (Number.isFinite(number) && number >= min && number <= max) {
          onChange(marker ? Math.round(number) : Math.round(number * 100) / 100);
        }
      }} onBlur={() => setDraft(undefined)} />
    <span className="quote-preview-effects__size-unit">{marker ? "%" : "pt"}</span>
  </label>;
}

export function QuotePreviewEffects({ style, onChange, disabled }: {
  style?: string;
  onChange: (style: string) => void;
  disabled?: boolean;
}) {
  const [effect, raw, rawColor, rawSize] = (style ?? "").split("-");
  const preset = presets.find(item => item.id === effect) ?? presets[0];
  const opacity = effect === preset.id && raw !== undefined ? Number(raw) : preset.opacity;
  const defaultColor = "color" in preset ? preset.color : undefined;
  const color = defaultColor ? colors.find(item => item.id === rawColor)?.id ?? defaultColor : undefined;
  const defaultSize = "size" in preset ? preset.size : undefined;
  // A previously signed underline without a size suffix renders at 0.65pt.
  // New selections explicitly encode 0.85pt without changing old links.
  const size = defaultSize === undefined ? undefined : rawSize === undefined
    ? effect === "underline" ? 0.65 : defaultSize : Number(rawSize);
  return <div className="quote-preview-effects" aria-label="PDF preview effects">
    <div className="quote-preview-effects__presets" role="group" aria-label="Effect">
      {presets.map(item => <button type="button" key={item.id} disabled={disabled}
        aria-pressed={effect === item.id} onClick={() => {
          if (effect !== item.id) onChange(styleFor(item.id, item.opacity, "color" in item ? item.color : undefined, "size" in item ? item.size : undefined));
        }}>
        <span className={`quote-preview-effects__sample quote-preview-effects__sample--${item.id}`} aria-hidden="true">
          <span>Some words</span><strong>The quote</strong><span>on the page</span>
        </span><span>{item.name}</span>
      </button>)}
    </div>
    <label className="quote-preview-effects__intensity"><span>Opacity</span>
      <input type="range" min="0" max="100" step="5" value={opacity} disabled={disabled}
        onChange={event => onChange(styleFor(preset.id, Number(event.target.value), color, size))} />
      <output>{opacity}%</output>
    </label>
    {/* Reserve one shared annotation row for every preset. */}
    <div className="quote-preview-effects__annotation" hidden={size === undefined}>
      <AnnotationSizeField key={preset.id} marker={preset.id === "marker"}
        value={size ?? 0.85} disabled={disabled || size === undefined}
        onChange={value => onChange(styleFor(preset.id, opacity, color, value))} />
      <div className="quote-preview-effects__colors" role="group" aria-label="Color">
        {colors.map(item => <button type="button" key={item.id} disabled={disabled || !color}
          aria-label={item.id} title={item.id} aria-pressed={color === item.id}
          style={{ backgroundColor: item.hex }} onClick={() => onChange(styleFor(preset.id, opacity, item.id, size))} />)}
      </div>
    </div>
  </div>;
}
