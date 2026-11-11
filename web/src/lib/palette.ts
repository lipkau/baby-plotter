/**
 * Kid colours: the dark-mode categorical steps, in their validated order.
 * Checked against the black page with the palette validator (all checks pass).
 */
export const KID_COLORS = [
  { hex: "#3987e5", name: "Blue" },
  { hex: "#d95926", name: "Orange" },
  { hex: "#199e70", name: "Aqua" },
  { hex: "#c98500", name: "Yellow" },
  { hex: "#d55181", name: "Magenta" },
  { hex: "#008300", name: "Green" },
  { hex: "#9085e9", name: "Violet" },
  { hex: "#e66767", name: "Red" },
] as const;

export const kidColor = (slot: number) => KID_COLORS[slot % KID_COLORS.length].hex;
