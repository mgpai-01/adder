"use client";

import { Pencil, X } from "lucide-react";
import { useState } from "react";
import { mondayOf, salePriceKey, salePriceOn } from "@/lib/supplyPrices";
import { saveSupplyPrice } from "@/lib/supplyPricesClient";

// "Sale prices" (admins only): what MGP sells each grade of pallet for — #1,
// #2, Regular, Block and any custom type. Like supply prices, a new price
// starts on a day and holds until the next change, so older weeks keep the
// price they had. Feeds "Product made" on each person's card.

const pad = (value: number) => String(value).padStart(2, "0");
const keyOf = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const addDays = (key: string, days: number) => {
  const date = new Date(`${key}T12:00:00`);
  date.setDate(date.getDate() + days);
  return keyOf(date);
};
const niceDay = (key: string) => new Date(`${key}T12:00:00`).toLocaleDateString([], { weekday: "short", month: "short", day: "numeric", year: "numeric" });

const BACK_OPTIONS = [
  { weeks: 0, label: "This week" },
  { weeks: 1, label: "1 week back" },
  { weeks: 2, label: "2 weeks back" },
  { weeks: 4, label: "4 weeks back" }
];

export default function SalePriceEditor({ grades, label = "Set sale prices" }: { grades: string[]; label?: string }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [weeksBack, setWeeksBack] = useState<number | null>(0);
  const [picked, setPicked] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const today = keyOf(new Date());
  const thisMonday = mondayOf(today);
  const start = weeksBack !== null ? addDays(thisMonday, -7 * weeksBack) : picked;
  const changed = grades.filter((grade) => {
    const text = (draft[grade] ?? "").trim();
    if (text === "") return false;
    const value = Number(text);
    return Number.isFinite(value) && value >= 0 && value !== salePriceOn(grade, start || today);
  });

  function openEditor() {
    setDraft(Object.fromEntries(grades.map((grade) => [grade, salePriceOn(grade, today)?.toFixed(2) ?? ""])));
    setError("");
    setOpen(true);
  }

  async function save() {
    if (!start || changed.length === 0) return;
    setSaving(true);
    setError("");
    for (const grade of changed) {
      const problem = await saveSupplyPrice({ supplyTypeId: salePriceKey(grade), unitCost: Math.round(Number(draft[grade]) * 100) / 100, effectiveFrom: start });
      if (problem) {
        setError(`${grade}: ${problem}`);
        setSaving(false);
        return;
      }
    }
    setSaving(false);
    setOpen(false);
  }

  const chip = (on: boolean) =>
    `min-h-0 rounded border px-3 py-2 text-sm font-black ${on ? "border-workshop-500 bg-workshop-500 text-white" : "border-steel-100 bg-white text-steel-900 hover:bg-steel-50"}`;

  return (
    <>
      <button
        type="button"
        onClick={openEditor}
        className="inline-flex min-h-0 items-center gap-1 rounded border border-steel-200 bg-white px-2.5 py-1.5 text-xs font-black text-steel-900 hover:bg-steel-50"
      >
        <Pencil size={12} /> {label}
      </button>
      {open && (
        <div className="fixed inset-0 z-[1100] flex items-start justify-center overflow-y-auto bg-black/40 p-4 pt-16" onClick={() => setOpen(false)}>
          <div className="w-full max-w-lg rounded-lg bg-white p-5 text-left text-steel-900 shadow-2xl" onClick={(event) => event.stopPropagation()}>
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xl font-black">Pallet sale prices</p>
                <p className="text-sm font-bold text-steel-500">What one pallet of each grade sells for. Admins only.</p>
              </div>
              <button type="button" aria-label="Close" onClick={() => setOpen(false)} className="min-h-0 rounded p-1 hover:bg-steel-100">
                <X size={18} />
              </button>
            </div>

            <div className="mt-4 overflow-hidden rounded border border-steel-100">
              {grades.map((grade) => {
                const now = salePriceOn(grade, today);
                return (
                  <label key={grade} className="flex items-center justify-between gap-3 border-b border-steel-100 px-3 py-2 last:border-b-0">
                    <span className="font-black">{grade}</span>
                    <span className="flex items-center gap-2">
                      <span className="text-xs font-bold text-steel-500">{now != null ? `now $${now.toFixed(2)}` : "not set"}</span>
                      <span className="font-black">$</span>
                      <input
                        className="field w-28"
                        inputMode="decimal"
                        placeholder="0.00"
                        value={draft[grade] ?? ""}
                        onChange={(event) => setDraft((current) => ({ ...current, [grade]: event.target.value.replace(/[^0-9.]/g, "") }))}
                        style={{ fontSize: 16 }}
                      />
                    </span>
                  </label>
                );
              })}
            </div>

            <p className="mt-4 text-xs font-black uppercase tracking-wide text-steel-500">Apply starting</p>
            <div className="mt-1 flex flex-wrap gap-2">
              {BACK_OPTIONS.map((option) => (
                <button key={option.weeks} type="button" className={chip(weeksBack === option.weeks)} onClick={() => setWeeksBack(option.weeks)}>
                  {option.label}
                </button>
              ))}
              <button type="button" className={chip(weeksBack === null)} onClick={() => setWeeksBack(null)}>
                Custom date
              </button>
            </div>
            {weeksBack === null && (
              <label className="mt-2 flex flex-wrap items-center gap-2 text-sm font-bold text-steel-700">
                New prices start on
                <input type="date" className="field" value={picked} onChange={(event) => setPicked(event.target.value)} />
              </label>
            )}
            {start && changed.length > 0 && (
              <p className="mt-3 rounded bg-steel-50 px-3 py-2.5 text-sm font-bold">
                {changed.length} price{changed.length === 1 ? "" : "s"} change from <b>{niceDay(start)}</b> on. Weeks before that keep their old prices.
              </p>
            )}

            {error && <p className="mt-3 rounded bg-red-50 px-3 py-2 text-sm font-bold text-red-700">{error}</p>}

            <div className="mt-4 flex justify-end gap-2">
              <button type="button" className={chip(false)} onClick={() => setOpen(false)}>
                Cancel
              </button>
              <button
                type="button"
                disabled={!start || changed.length === 0 || saving}
                onClick={() => void save()}
                className="min-h-0 rounded bg-workshop-500 px-4 py-2 text-sm font-black text-white hover:bg-workshop-700 disabled:opacity-50"
              >
                {saving ? "Saving…" : "Save prices"}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
