/** A tiny '#rrggbb' helper (pure, no three.js) used to feed the backdrop presets' colours to shaders. */

/** Parse '#rgb' or '#rrggbb' into 0..1 sRGB components. Anything unparsable yields black. */
export function hexToRgb(hex: string): [number, number, number] {
  let h = hex.trim().replace(/^#/, '');
  if (h.length === 3) h = h[0]! + h[0]! + h[1]! + h[1]! + h[2]! + h[2]!;
  if (!/^[0-9a-fA-F]{6}$/.test(h)) return [0, 0, 0];
  const n = parseInt(h, 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}
