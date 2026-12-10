"use client";

import { Pencil, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { mondayOf, supplyPriceHistory, supplyPriceOn } from "@/lib/supplyPrices";
import { saveSupplyPrice } from "@/lib/supplyPricesClient";
import type { SupplyType } from "@/lib/types";

// "Edit prices" on the Production Grid's Supplies rows (admins only): set a
// supply's price and when it starts: a whole week (from its Monday) or any
// exact day (Custom date). It holds until the next change, so everything
// before the start keeps its old price.

const money = (value: number) => `$${value.toFixed(2)}`;
const pad = (value: number) => String(value).padStart(2, "0");
const keyOf = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const addDays = (key: string, days: number) => {
  const date = new Date(`${key}T12:00:00`);
  date.setDate(date.getDate() + days);
  return keyOf(date);
};
const nice = (key: string) => new Date(`${key}T12:00:00`).toLocaleDateString([], { month: "short", day: "numeric" });
const niceDay = (key: string) => new Date(`${key}T12:00:00`).toLocaleDateString([], { weekday: "short", month: "short", day: "numeric", year: "numeric" });

const BACK_OPTIONS = [
  { weeks: 0, label: "This week" },
  { weeks: 1, label: "1 week back" },
  { weeks: 2, label: "2 weeks back" },
  { weeks: 4, label: "4 weeks back" }
];

export default function SupplyPriceEditor({ supplyTypes }: { supplyTypes: SupplyType[] }) {
  const active = supplyTypes.filter((supply) => supply.active);
  const [open, setOpen] = useState(false);
  const [supplyId, setSupplyId] = useState(active[0]?.id ?? "");
  const [price, setPrice] = useState("");
  const [weeksBack, setWeeksBack] = useState<number | null>(0);
  const [picked, setPicked] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const thisMonday = mondayOf(keyOf(new Date()));
  const supply = active.find((item) => item.id === supplyId) ?? active[0];
  const current = supply ? supplyPriceOn(supply, keyOf(new Date())) : undefined;
  const start = weeksBack !== null ? addDays(thisMonday, -7 * weeksBack) : picked;
  const amount = Number(price);
  const valid = Boolean(supply) && price.trim() !== "" && Number.isFinite(amount) && amount >= 0 && Boolean(start);

  // The weeks this re-prices: from the start Monday up to this week, or up
  // to the next change already set after it.
  const affected = useMemo(() => {
    if (!supply || !start) return [] as string[];
    const nextChange = supplyPriceHistory(supply.id).find((change) => change.effectiveFrom > start)?.effectiveFrom;
    const weeks: string[] = [];
    for (let monday = mondayOf(start); monday <= thisMonday && (!nextChange || monday < nextChange); monday = addDays(monday, 7)) weeks.push(monday);
    return weeks;
  }, [supply, start, thisMonday]);
  const before = supply && start ? supplyPriceOn(supply, addDays(start, -1)) : undefined;

  useEffect(() => {
    if (!open) return;
    setPrice(current != null ? current.toFixed(2) : "");
    setError("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, supplyId]);

  async function save() {
    if (!supply || !valid) return;
    setSaving(true);
    setError("");
    const problem = await saveSupplyPrice({ supplyTypeId: supply.id, unitCost: Math.round(amount * 100) / 100, effectiveFrom: start });
    setSaving(false);
    if (problem) setError(problem);
    else setOpen(false);
  }

  const chip = (on: boolean) =>
    `min-h-0 rounded border px-3 py-2 text-sm font-black ${on ? "border-workshop-500 bg-workshop-500 text-white" : "border-steel-100 bg-white text-steel-900 hover:bg-steel-50"}`;

  if (!supply) return null;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="ml-2 inline-flex min-h-0 items-center gap-1 rounded border border-steel-200 bg-white px-2 py-1 text-[11px] font-black normal-case tracking-normal text-steel-900 hover:bg-steel-50"
      >
        <Pencil size={11} /> Edit prices
      </button>
      {open && (
        <div className="fixed inset-0 z-[1100] flex items-start justify-center overflow-y-auto bg-black/40 p-4 pt-16 normal-case tracking-normal" onClick={() => setOpen(false)}>
          <div className="w-full max-w-lg rounded-lg bg-white p-5 text-left text-steel-900 shadow-2xl" onClick={(event) => event.stopPropagation()}>
            <div className="flex items-start justify-between gap-3">
              <p className="text-xl font-black">Edit supply price</p>
              <button type="button" aria-label="Close" onClick={() => setOpen(false)} className="min-h-0 rounded p-1 hover:bg-steel-100">
                <X size={18} />
              </button>
            </div>

            <label className="mt-4 block text-xs font-black uppercase tracking-wide text-steel-500">Supply</label>
            <select className="field mt-1 w-full" value={supply.id} onChange={(event) => setSupplyId(event.target.value)}>
              {active.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>

            <label className="mt-4 block text-xs font-black uppercase tracking-wide text-steel-500">New price</label>
            <div className="mt-1 flex items-center gap-2">
              <span className="text-lg font-black">$</span>
              <input
                className="field w-36"
                inputMode="decimal"
                value={price}
                onChange={(event) => setPrice(event.target.value.replace(/[^0-9.]/g, ""))}
                style={{ fontSize: 16 }}
              />
              <span className="text-sm font-bold text-steel-500">
                per {supply.unit}
                {current != null ? ` · now ${money(current)}` : ""}
              </span>
            </div>

            <label className="mt-4 block text-xs font-black uppercase tracking-wide text-steel-500">Apply starting</label>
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
                New price starts on
                <input type="date" className="field" value={picked} onChange={(event) => setPicked(event.target.value)} />
              </label>
            )}

            {valid && (
              <div className="mt-3 rounded bg-steel-50 px-3 py-2.5 text-sm font-bold">
                New price {money(amount)} applies from <b>{niceDay(start)}</b>
                {affected.length > 0 && affected[affected.length - 1] < thisMonday ? ` through the week of ${nice(affected[affected.length - 1])}` : " onward"}.
                {before != null && ` Days before keep ${money(before)}.`}
                <br />
                This changes supply costs on {affected.length} week{affected.length === 1 ? "" : "s"}
                {affected.length > 0 && affected.length <= 8 ? `: ${affected.map(nice).join(", ")}` : ""}.
              </div>
            )}

            {/* Where each price started, newest first, with the one in effect today marked. */}
            <div className="mt-4">
              <p className="text-xs font-black uppercase tracking-wide text-steel-500">Price history — {supply.name}</p>
              <div className="mt-1 overflow-hidden rounded border border-steel-100 text-sm">
                {(() => {
                  const today = keyOf(new Date());
                  const changes = [...supplyPriceHistory(supply.id)].reverse();
                  const inEffect = changes.find((change) => change.effectiveFrom <= today)?.effectiveFrom ?? "built-in";
                  const rows = [
                    ...changes.map((change) => ({ key: change.effectiveFrom, price: change.unitCost, from: `Started ${niceDay(change.effectiveFrom)}` })),
                    ...(supply.unitCost != null ? [{ key: "built-in", price: supply.unitCost, from: "Original price (before any change)" }] : [])
                  ];
                  return rows.map((row) => (
                    <div key={row.key} className={`flex items-center justify-between gap-3 border-b border-steel-100 px-3 py-2 last:border-b-0 ${row.key === inEffect ? "bg-workshop-100" : "bg-white"}`}>
                      <span className="font-bold text-steel-700">
                        {row.from}
                        {row.key === inEffect && <span className="ml-2 rounded bg-workshop-500 px-1.5 py-0.5 text-[10px] font-black uppercase text-white">Now</span>}
                        {row.key !== "built-in" && row.key > today && <span className="ml-2 text-xs font-black uppercase text-steel-400">upcoming</span>}
                      </span>
                      <span className="font-black">{money(row.price)}</span>
                    </div>
                  ));
                })()}
              </div>
            </div>

            {error && <p className="mt-3 rounded bg-red-50 px-3 py-2 text-sm font-bold text-red-700">{error}</p>}

            <div className="mt-4 flex justify-end gap-2">
              <button type="button" className={chip(false)} onClick={() => setOpen(false)}>
                Cancel
              </button>
              <button
                type="button"
                disabled={!valid || saving}
                onClick={() => void save()}
                className="min-h-0 rounded bg-workshop-500 px-4 py-2 text-sm font-black text-white hover:bg-workshop-700 disabled:opacity-50"
              >
                {saving ? "Saving…" : "Save price"}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
