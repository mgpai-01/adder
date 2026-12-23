// The only groups trailers are sorted into, top to bottom after Trucks:
// Boxes, 53 ft, 48 ft, 45 ft, 54 ft flatbeds, Flatbeds. A trailer that isn't
// 53, 48 or 45 ft (another length, or no length in its name) goes to Boxes if
// its name says box; a 54 ft flatbed gets its own group; any other flatbed
// goes to Flatbeds (see trailerSize in lib/samsara.ts).
export type TrailerGroup = "Boxes" | "53 ft" | "48 ft" | "45 ft" | "54 ft flatbeds" | "Flatbeds";
export const TRAILER_GROUPS: TrailerGroup[] = ["Boxes", "53 ft", "48 ft", "45 ft", "54 ft flatbeds", "Flatbeds"];

export function trailerGroup(size: string): TrailerGroup {
  const feet = parseInt(size, 10);
  if (feet === 53) return "53 ft";
  if (feet === 48) return "48 ft";
  if (feet === 45) return "45 ft";
  if (!/flatbed/i.test(size)) return "Boxes";
  return feet === 54 ? "54 ft flatbeds" : "Flatbeds";
}

export function trailerGroupRank(size: string): number {
  return TRAILER_GROUPS.indexOf(trailerGroup(size));
}

// Colors for the unit tags (yard board, tables, cards): trucks dark green;
// 53 ft dodger blue, 48 ft light blue, 45 ft gray, Boxes white, Flatbeds
// black; "other"
// units (equipment, assets) mint green.
// `bg`/`fg` are the tag's fill and text; `label` is a darker shade of the
// same color for headings on white (light blue / mint text would be faint).
// `border` outlines a tag that would vanish on a white card (white boxes).
export type UnitColor = { bg: string; fg: string; label: string; border?: string };

const TRUCK: UnitColor = { bg: "#2a6b40", fg: "#ffffff", label: "#2a6b40" };
const FT53: UnitColor = { bg: "#1e90ff", fg: "#ffffff", label: "#1a73cc" };
const FT48: UnitColor = { bg: "#87cefa", fg: "#0b2a40", label: "#2b86bf" };
const FT45: UnitColor = { bg: "#808a93", fg: "#ffffff", label: "#5f6a73" };
const BOX: UnitColor = { bg: "#ffffff", fg: "#17222b", label: "#17222b", border: "#9aa5ae" };
const FLATBED: UnitColor = { bg: "#111111", fg: "#ffffff", label: "#111111", border: "#4b5563" };
const MINT: UnitColor = { bg: "#98e2c6", fg: "#0f3d2a", label: "#2f8f66" };

// The color of a group's heading: its own color, even when the tags inside
// are colored per trailer (the 53 ft row's boxes and flatbeds).
export function groupColor(group: TrailerGroup): UnitColor {
  return group === "53 ft" ? FT53 : group === "48 ft" ? FT48 : group === "45 ft" ? FT45 : group === "Boxes" ? BOX : FLATBED;
}

export function unitColor(kind: string, size = ""): UnitColor {
  if (kind === "truck") return TRUCK;
  if (kind !== "trailer") return MINT;
  const group = trailerGroup(size);
  // Inside the 53 ft row, box trailers are white and flatbeds black, the same
  // as the Boxes and Flatbeds rows.
  if (group === "53 ft") return /box/i.test(size) ? BOX : FLATBED;
  return group === "48 ft" ? FT48 : group === "45 ft" ? FT45 : group === "Flatbeds" || group === "54 ft flatbeds" ? FLATBED : BOX;
}
