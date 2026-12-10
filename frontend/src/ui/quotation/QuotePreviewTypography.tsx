import { QuotePresetStrip } from "./QuotePresetStrip";

const presets = [
  { name: "Classic", style: "text6-classic-regular-0-128-dark" },
  { name: "E-reader", style: "text3-charter-regular-0-150-eink" },
  { name: "Typescript", style: "text3-mono-regular-0-140-linen" },
  { name: "Bookish", style: "text3-garamond-regular-0-142-white" },
  { name: "Fine Press", style: "text3-baskerville-regular-0-145-ivory" },
  { name: "Editorial", style: "text3-roman-bold-0-132-white" },
  { name: "Modernist", style: "text3-sans-medium-0-132-dark" },
];

export function QuotePreviewTypography({ style, onChange, disabled }: {
  style?: string;
  onChange: (style: string) => void;
  disabled?: boolean;
}) {
  return <div className="quote-preview-effects quote-preview-typography" aria-label="Text preview typography">
    <QuotePresetStrip label="Typography preset" presets={presets} identity={preset => preset.name} name={preset => preset.name}
      selected={preset => (style ?? presets[0].style) === preset.style} disabled={disabled}
      onSelect={preset => onChange(preset.style)} sample={preset => {
        const [, face, weight, , , surface] = preset.style.split("-");
        return <span aria-hidden="true" className={`quote-preview-typography__sample quote-paper--${surface} quote-face--${face} quote-weight--${weight}`}>Aa</span>;
      }} />
  </div>;
}
