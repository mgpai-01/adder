// Supply prices that change over time (Production Grid → Supplies → Edit
// prices). Each change starts on a Monday and holds until the next change;
// before a supply's first change, its built-in price (lib/data.ts) applies.
// So moving the nail price "2 weeks back" re-prices those 2 weeks and the
// current one, and leaves every older week as it was.
//
// The price list is loaded once per session (admins only — it's all money)
// and kept here, so every place that shows a supply cost asks the same
// question: what did this supply cost on this date?
import type { DailyEntry, SupplyType } from "./types";

export type SupplyPrice = { supplyTypeId: string; effectiveFrom: string; unitCost: number };

let book: SupplyPrice[] = [];

export function setSupplyPriceBook(prices: SupplyPrice[]): void {
  // Newest start first, so the first match on or before a date is the answer.
  book = [...prices].sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom));
}

export function supplyPriceHistory(supplyTypeId: string): SupplyPrice[] {
  return book.filter((price) => price.supplyTypeId === supplyTypeId).reverse();
}

// What one unit cost on `date` (YYYY-MM-DD). Undefined when the supply has no
// price at all.
export function supplyPriceOn(supply: SupplyType, date: string): number | undefined {
  const change = book.find((price) => price.supplyTypeId === supply.id && price.effectiveFrom <= date);
  return change ? change.unitCost : supply.unitCost;
}

// Pallet sale prices share this book (and its table): their ids are
// "sale:<grade>" — e.g. "sale:#1", "sale:regular" — so a sale price also
// starts on a day and holds until the next change, and older weeks keep the
// price they had. Admins only, like supply costs.
export function salePriceKey(gradeLabel: string): string {
  return `sale:${gradeLabel.trim().toLowerCase().replace(/\s+/g, " ")}`;
}

export function salePriceOn(gradeLabel: string, date: string): number | undefined {
  const id = salePriceKey(gradeLabel);
  return book.find((price) => price.supplyTypeId === id && price.effectiveFrom <= date)?.unitCost;
}

// Cost of one supply across entries, each day at that day's price.
export function supplyCostFor(entries: DailyEntry[], supply: SupplyType): number {
  let total = 0;
  for (const entry of entries) {
    for (const line of entry.supplies ?? []) {
      if (line.supplyTypeId === supply.id) total += Number(line.quantity || 0) * (supplyPriceOn(supply, entry.date) ?? 0);
    }
  }
  return total;
}

// The Monday that starts the week of `date`.
export function mondayOf(date: string): string {
  const day = new Date(`${date}T12:00:00`);
  const shift = day.getDay() === 0 ? -6 : 1 - day.getDay();
  day.setDate(day.getDate() + shift);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`;
}

// Supplies cost (each day at that day's price) plus sales tax on taxable
// supplies, for a set of entries.
export function supplySpendFor(entries: DailyEntry[], supplyTypes: SupplyType[], taxRate: number): number {
  let total = 0;
  for (const supply of supplyTypes) {
    const cost = supplyCostFor(entries, supply);
    total += supply.taxable ? cost * (1 + taxRate) : cost;
  }
  return total;
}
