// Groups a person's week of pallets by the grade line under each pallet name
// all the #1s, all the #2s, Regular and Block. Shared by the Production Grid's
// "This week by grade" panel, the Excel export and the Pay PDF, so all three
// show the same numbers. Pallet types that share a grade line add together,
// rejects come last, and grades with nothing this week are left out.
import type { PalletType } from "@/lib/types";

export type GradeRow = { pallet: PalletType; weeklyQty: number; weeklyAmount: number };
export type GradeGroup = { key: string; label: string; qty: number; amount: number; reject: boolean; color: string; share: string };

// Fixed colors for the usual grades; anything else (custom types) takes the
// next color from the spare list, in grid order.
const KNOWN: Array<[RegExp, string]> = [
  [/#\s*1\b/, "#2a6b40"],
  [/#\s*2\b/, "#6a9e78"],
  [/^regular$/i, "#3b82c4"],
  [/^block$/i, "#c98a2b"],
  [/cut/i, "#8b6bd1"]
];
const COMMON: Array<[RegExp, string]> = [
  [/#\s*1\b/, "#1"],
  [/#\s*2\b/, "#2"],
  [/\bregular\b/i, "Regular"],
  [/\bblock\b/i, "Block"]
];
const SPARE = ["#0f9488", "#d9467a", "#5b6ee1", "#9a7b2f", "#4b8f2f", "#c2410c", "#64748b"];
const REJECT = "#d64545";

// The group a pallet name adds into: "#1", "#2", "Regular", "Block", or its
// own name (cut, custom types). Used by the live board's columns too.
export function gradeGroupLabel(name: string): string {
  const trimmed = name.trim();
  return COMMON.find(([test]) => test.test(trimmed))?.[1] ?? trimmed;
}

// The usual groups in a fixed order, so the live board's columns don't jump
// around; anything else comes after them.
export const GRADE_ORDER = ["#1", "#2", "Regular", "Block"];

// The color used for a group in the totals panel (undefined for custom types).
export function gradeColor(label: string): string | undefined {
  return KNOWN.find(([test]) => test.test(label))?.[1];
}

export function gradeGroups(rows: GradeRow[]): { groups: GradeGroup[]; good: number } {
  const byKey = new Map<string, Omit<GradeGroup, "color" | "share">>();
  for (const { pallet, weeklyQty, weeklyAmount } of rows) {
    const reject = pallet.category === "QC Deductions";
    const name = (pallet.description || pallet.code).trim();
    // Every #1 adds together, every #2, every Regular and every Block, from
    // any station; anything else (cut, custom types) keeps its own name.
    const common = COMMON.find(([test]) => test.test(name))?.[1];
    const label = reject ? "Rejects" : common ?? name;
    const key = reject ? "__rejects" : label.toLowerCase().replace(/\s+/g, " ");
    const group = byKey.get(key) ?? { key, label, qty: 0, amount: 0, reject };
    group.qty += weeklyQty;
    group.amount += weeklyAmount;
    byKey.set(key, group);
  }
  const list = [...byKey.values()].filter((group) => group.qty !== 0).sort((a, b) => Number(a.reject) - Number(b.reject));
  const good = list.filter((group) => !group.reject).reduce((sum, group) => sum + Math.max(0, group.qty), 0);
  let spare = 0;
  const groups = list.map((group) => ({
    ...group,
    color: group.reject ? REJECT : KNOWN.find(([test]) => test.test(group.label))?.[1] ?? SPARE[spare++ % SPARE.length],
    share: group.reject ? "deducted" : good > 0 ? `${Math.round((group.qty / good) * 100)}%` : "—"
  }));
  return { groups, good };
}

// Each pallet type's week for one person: quantity and dollars, in grid order.
export function gradeRowsFor(
  pallets: PalletType[],
  entries: Array<{ lines: Array<{ palletTypeId: string; quantity: number | string }> }>,
  resolve: (palletTypeId: string) => string
): GradeRow[] {
  return pallets.map((pallet) => {
    const weeklyQty = entries.reduce(
      (total, entry) => total + entry.lines.reduce((sum, line) => sum + (resolve(line.palletTypeId) === pallet.id ? Number(line.quantity || 0) : 0), 0),
      0
    );
    return { pallet, weeklyQty, weeklyAmount: weeklyQty * Number(pallet.rate ?? 0) };
  });
}
