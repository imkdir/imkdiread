/** CSS time tokens may be serialized in seconds or milliseconds, including
 * by production CSS minification. WAAPI and frame clocks require milliseconds. */
export function panelMotionDuration(style: CSSStyleDeclaration, property: string, fallbackMs: number): number {
  const value = style.getPropertyValue(property).trim();
  const match = /^([+-]?(?:\d*\.\d+|\d+)(?:e[+-]?\d+)?)(ms|s)$/i.exec(value);
  if (!match) return fallbackMs;
  const duration = Number(match[1]) * (match[2].toLowerCase() === "s" ? 1000 : 1);
  return Number.isFinite(duration) && duration >= 0 ? duration : fallbackMs;
}
