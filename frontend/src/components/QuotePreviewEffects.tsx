const presets = [
  { id: "blur", name: "Soft Focus" },
  { id: "fade", name: "Fade" },
  { id: "erase", name: "Erase" },
  { id: "redact", name: "Redacted" },
  { id: "blueprint", name: "Blueprint" },
  { id: "graphite", name: "Graphite" },
  { id: "ruling", name: "Ruled Lines" },
  { id: "sepia", name: "Sepia" },
  { id: "spotlight", name: "Spotlight" },
] as const;

export function QuotePreviewEffects({ style, onChange, disabled }: {
  style?: string;
  onChange: (style: string) => void;
  disabled?: boolean;
}) {
  const [effect, raw] = (style ?? "blur-30").split("-");
  const intensity = Number(raw);
  return <div className="quote-preview-effects" aria-label="PDF preview effects">
    <div className="quote-preview-effects__presets" role="group" aria-label="Effect">
      {presets.map(({ id, name }) => <button type="button" key={id} disabled={disabled}
        aria-pressed={effect === id} onClick={() => onChange(`${id}-${intensity}`)}>
        <span className={`quote-preview-effects__sample quote-preview-effects__sample--${id}`} aria-hidden="true">
          <span>Some words</span><strong>The quote</strong><span>on the page</span>
        </span><span>{name}</span>
      </button>)}
    </div>
    <label className="quote-preview-effects__intensity"><span>Intensity</span>
      <input type="range" min="0" max="100" step="5" value={intensity} disabled={disabled}
        onChange={event => onChange(`${effect}-${event.target.value}`)} />
      <output>{intensity}%</output>
    </label>
  </div>;
}
