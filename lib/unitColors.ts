// Colors for the unit tags (yard board, tables, cards): trucks dark green;
// trailers by length — 53 ft dodger blue, 48 ft light blue, 45 ft gray, any
// other length mint green; "other" units (equipment, assets) mint green.
// Trailers whose length isn't in their name stay orange for now.
// `bg`/`fg` are the tag's fill and text; `label` is a darker shade of the
// same color for headings on white (light blue / mint text would be faint).
export type UnitColor = { bg: string; fg: string; label: string };

const TRUCK: UnitColor = { bg: "#2a6b40", fg: "#ffffff", label: "#2a6b40" };
const FT53: UnitColor = { bg: "#1e90ff", fg: "#ffffff", label: "#1a73cc" };
const FT48: UnitColor = { bg: "#87cefa", fg: "#0b2a40", label: "#2b86bf" };
const FT45: UnitColor = { bg: "#808a93", fg: "#ffffff", label: "#5f6a73" };
const MINT: UnitColor = { bg: "#98e2c6", fg: "#0f3d2a", label: "#2f8f66" };
const NO_SIZE: UnitColor = { bg: "#c2410c", fg: "#ffffff", label: "#c2410c" };

export function unitColor(kind: string, size = ""): UnitColor {
  if (kind === "truck") return TRUCK;
  if (kind !== "trailer") return MINT;
  const feet = parseInt(size, 10);
  if (!feet) return NO_SIZE;
  if (feet === 53) return FT53;
  if (feet === 48) return FT48;
  if (feet === 45) return FT45;
  return MINT;
}

// The order trailer groups are listed in, top to bottom: boxes (no length in
// the name), 53 ft, 48 ft, 45 ft, then any other length, longest first.
// Trucks come before all of these and "Other" equipment after.
export function trailerGroupRank(size: string): number {
  const feet = parseInt(size, 10);
  if (!feet) return 0;
  if (feet === 53) return 1;
  if (feet === 48) return 2;
  if (feet === 45) return 3;
  return 100 - feet / 100;
}
