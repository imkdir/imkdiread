const families = [
  ["classic", "Classic"], ["garamond", "Garamond"], ["baskerville", "Baskerville"],
  ["roman", "Roman"], ["charter", "Charter"], ["sans", "Sans Serif"], ["mono", "Typewriter"],
] as const;
const weights = [["regular", "Regular"], ["medium", "Medium"], ["bold", "Bold"]] as const;
const papers = [["dark", "Dark"], ["white", "Paper White"], ["eink", "E-ink"], ["ivory", "Ivory"], ["parchment", "Parchment"], ["linen", "Linen"]] as const;
const presets = [
  { name: "Classic", style: "text2-classic-regular-0-128-dark" },
  { name: "Aldine", style: "text2-garamond-regular-0-142-parchment" },
  { name: "Fine Press", style: "text2-baskerville-regular-0-145-ivory" },
  { name: "Editorial", style: "text2-roman-bold-0-132-white" },
  { name: "Modernist", style: "text2-sans-medium-0-132-dark" },
  { name: "E-reader", style: "text2-charter-regular-0-150-eink" },
  { name: "Typescript", style: "text2-mono-regular-0-140-linen" },
];

export function QuotePreviewTypography({ style, onChange, disabled }: {
  style?: string;
  onChange: (style: string) => void;
  disabled?: boolean;
}) {
  const [, family = "classic", weight = "regular", size = "0", spacing = "128", paper = "dark"] = (style ?? presets[0].style).split("-");
  function update(change: Partial<{ family: string; weight: string; size: string; spacing: string; paper: string }>) {
    const next = { family, weight, size, spacing, paper, ...change };
    onChange(["text2", next.family, next.weight, next.size, next.spacing, next.paper].join("-"));
  }
  return <div className="quote-preview-effects quote-preview-typography" aria-label="Text preview typography">
    <div className="quote-preview-effects__presets" role="group" aria-label="Typography preset">
      {presets.map(preset => {
        const [, face, weight, , , surface] = preset.style.split("-");
        return <button key={preset.name} type="button" disabled={disabled}
          aria-pressed={(style ?? presets[0].style) === preset.style} onClick={() => onChange(preset.style)}>
          <span aria-hidden="true" className={`quote-preview-typography__sample quote-paper--${surface} quote-face--${face} quote-weight--${weight}`}>Aa</span>
          <span>{preset.name}</span>
        </button>;
      })}
    </div>
    <div className="quote-preview-typography__fields">
      <label><span>Font Family</span><select value={family} disabled={disabled} onChange={event => update({ family: event.target.value })}>
        {families.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select></label>
      <label><span>Font Weight</span><select value={weight} disabled={disabled} onChange={event => update({ weight: event.target.value })}>
        {weights.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select></label>
      <label><span>Font Size</span><select value={size} disabled={disabled} onChange={event => update({ size: event.target.value })}>
        <option value="0">Auto</option>{Array.from({ length: 49 }, (_, i) => i + 28).map(value => <option key={value} value={value}>{value} px</option>)}
      </select></label>
      <label><span>Line Spacing</span><select value={spacing} disabled={disabled} onChange={event => update({ spacing: event.target.value })}>
        {Array.from({ length: 81 }, (_, i) => i + 100).map(value => <option key={value} value={value}>{(value / 100).toFixed(2)}</option>)}
      </select></label>
    </div>
    <div className="quote-preview-typography__papers" role="group" aria-label="Paper material">
      {papers.map(([id, label]) => <button type="button" key={id} disabled={disabled} aria-pressed={paper === id} onClick={() => update({ paper: id })}>
        <span aria-hidden="true" className={`quote-preview-typography__paper quote-paper--${id}`} /><span>{label}</span>
      </button>)}
    </div>
  </div>;
}
