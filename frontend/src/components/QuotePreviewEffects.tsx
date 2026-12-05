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
  { id: "underline", name: "Underline", opacity: 100, color: "red" },
  { id: "marker", name: "Marker", opacity: 20, color: "green" },
] as const;

function styleFor(effect: string, opacity: number, color?: string) {
  return [effect, opacity, color].filter(value => value !== undefined).join("-");
}

export function QuotePreviewEffects({ style, onChange, disabled }: {
  style?: string;
  onChange: (style: string) => void;
  disabled?: boolean;
}) {
  const [effect, raw, rawColor] = (style ?? "").split("-");
  const preset = presets.find(item => item.id === effect) ?? presets[0];
  const opacity = effect === preset.id && raw !== undefined ? Number(raw) : preset.opacity;
  const defaultColor = "color" in preset ? preset.color : undefined;
  const color = defaultColor ? colors.find(item => item.id === rawColor)?.id ?? defaultColor : undefined;
  return <div className="quote-preview-effects" aria-label="PDF preview effects">
    <div className="quote-preview-effects__presets" role="group" aria-label="Effect">
      {presets.map(item => <button type="button" key={item.id} disabled={disabled}
        aria-pressed={effect === item.id} onClick={() => {
          if (effect !== item.id) onChange(styleFor(item.id, item.opacity, "color" in item ? item.color : undefined));
        }}>
        <span className={`quote-preview-effects__sample quote-preview-effects__sample--${item.id}`} aria-hidden="true">
          <span>Some words</span><strong>The quote</strong><span>on the page</span>
        </span><span>{item.name}</span>
      </button>)}
    </div>
    <label className="quote-preview-effects__intensity"><span>Opacity</span>
      <input type="range" min="0" max="100" step="5" value={opacity} disabled={disabled}
        onChange={event => onChange(styleFor(preset.id, Number(event.target.value), color))} />
      <output>{opacity}%</output>
    </label>
    {/* Reserve the swatch row so selecting a colored effect does not resize the card. */}
    <div className="quote-preview-effects__colors" role="group" aria-label="Color" hidden={!color}>
      {colors.map(item => <button type="button" key={item.id} disabled={disabled || !color}
        aria-label={item.id} title={item.id} aria-pressed={color === item.id}
        style={{ backgroundColor: item.hex }} onClick={() => onChange(styleFor(preset.id, opacity, item.id))} />)}
    </div>
  </div>;
}
