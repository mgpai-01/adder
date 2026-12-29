"use client";

import { ChevronDown } from "lucide-react";
import { useEffect, useState } from "react";
import SalePriceEditor from "@/components/SalePriceEditor";
import { salePriceOn } from "@/lib/supplyPrices";
import { SUPPLY_PRICES_EVENT } from "@/lib/supplyPricesClient";

// "What they made the company" on each person's Production Grid card (admins
// only): what we paid them plus the supplies they used, next to the product
// they made at sale price — and what that leaves for the company.
//   Paid = piece pay + make-up + weekly bonus (when AMG hours are in).
//   Supplies = nail rolls, blades… logged × their price that day.
//   Product made = each grade's pallets × its sale price, less rejects at the
//   week's average sale price.

export type ValueGroup = { label: string; color: string; qty: number };
export type ValueSupply = { id: string; name: string; unit: string; qty: number; cost: number };

const PAY = "#5c6a73";
const SUPPLY_COLORS = ["#c2620a", "#7c3aed", "#0f766e", "#be185d"];
const usd = (value: number) => `${value < 0 ? "−" : ""}$${Math.abs(Math.round(value)).toLocaleString("en-US")}`;
const usd2 = (value: number) => `${value < 0 ? "−" : ""}$${Math.abs(value).toFixed(2)}`;
const cents = (value: number) => (Math.abs(value) < 1 ? `${Math.round(value * 100)} cents` : usd2(value));
const pct = (value: number) => `${(value * 100).toFixed(1)}%`;

export default function CompanyValue({
  name,
  subtitle,
  weekStart,
  paid,
  supplies,
  groups,
  rejects,
  npp,
  nppGoal,
  grades
}: {
  name: string;
  subtitle: string;
  weekStart: string;
  paid: { piece: number; makeup: number; bonus: number | null };
  supplies: ValueSupply[];
  groups: ValueGroup[];
  rejects: number;
  npp: number | null;
  nppGoal: number;
  grades: string[];
}) {
  const [open, setOpen] = useState(false);
  // Redraw when sale prices change (they live in the shared price book).
  const [, setVersion] = useState(0);
  useEffect(() => {
    const bump = () => setVersion((value) => value + 1);
    window.addEventListener(SUPPLY_PRICES_EVENT, bump);
    return () => window.removeEventListener(SUPPLY_PRICES_EVENT, bump);
  }, []);

  const first = name.trim().split(/\s+/)[0] || name;
  const priced = groups.map((group) => ({ ...group, price: salePriceOn(group.label, weekStart) }));
  const missing = priced.filter((group) => group.qty > 0 && group.price == null).map((group) => group.label);
  const goodQty = priced.reduce((sum, group) => sum + group.qty, 0);
  const pricedQty = priced.reduce((sum, group) => sum + (group.price != null ? group.qty : 0), 0);
  const goodValue = priced.reduce((sum, group) => sum + group.qty * (group.price ?? 0), 0);
  const avgPrice = pricedQty > 0 ? goodValue / pricedQty : 0;
  const rejectValue = rejects * avgPrice;
  const product = goodValue - rejectValue;
  const pallets = goodQty - rejects;

  const paidTotal = paid.piece + paid.makeup + (paid.bonus ?? 0);
  const supplyTotal = supplies.reduce((sum, supply) => sum + supply.cost, 0);
  const spent = paidTotal + supplyTotal;
  const left = product - spent;
  const ratio = spent > 0 ? product / spent : 0;
  const perPallet = (value: number) => (pallets > 0 ? value / pallets : 0);
  const share = (value: number) => (product > 0 ? Math.max(0, value / product) : 0);
  const hasPrices = pricedQty > 0;

  const payParts = [
    `piece pay ${usd(paid.piece)}`,
    paid.makeup > 0 ? `make-up ${usd(paid.makeup)}` : "",
    paid.bonus ? `bonus ${usd(paid.bonus)}` : ""
  ].filter(Boolean);
  const used = supplies.filter((supply) => supply.qty > 0);

  return (
    <div className="w-full overflow-hidden rounded-[12px] border border-steel-100 bg-white text-steel-900">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="flex min-h-0 w-full flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 text-left hover:bg-steel-50"
        aria-expanded={open}
      >
        <span className="text-[11px] font-black uppercase tracking-[0.08em] text-steel-600">What {first} made the company</span>
        <span className="rounded border border-[#f3d69a] bg-[#fff4dc] px-1.5 py-0.5 text-[10px] font-black text-[#7a4b00]">🔒 Admins only</span>
        <span className="ml-auto flex flex-wrap items-center gap-x-3 gap-y-1 text-sm font-bold text-steel-500">
          <span>Paid <b className="text-steel-900">{usd(paidTotal)}</b></span>
          <span>Supplies <b className="text-steel-900">{usd(supplyTotal)}</b></span>
          <span>Product made <b className="text-[#1d5733]">{hasPrices ? usd(product) : "set prices"}</b></span>
          {hasPrices && spent > 0 && <span className="rounded-full bg-[#e3f3e9] px-2 py-0.5 font-black text-[#1f7a45]">{usd2(ratio)} per $1</span>}
          <ChevronDown size={18} className={`transition-transform ${open ? "rotate-180" : ""}`} />
        </span>
      </button>

      {open && (
        <div className="border-t border-steel-100 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-bold text-steel-500">{subtitle} · {pallets.toLocaleString("en-US")} good pallets</p>
            <SalePriceEditor grades={grades} />
          </div>

          {!hasPrices ? (
            <div className="mt-3 rounded-[12px] border border-dashed border-steel-300 bg-steel-50 p-5 text-center">
              <p className="text-lg font-black">Add sale prices to see Product made</p>
              <p className="mt-1 text-sm font-bold text-steel-500">
                Click <b>Set sale prices</b> and enter what a #1, #2, Regular and Block pallet sells for. Paid and Supplies above are already filled in.
              </p>
            </div>
          ) : (
            <>
              <div className="mt-3 grid items-stretch gap-2 md:grid-cols-[1fr_32px_1fr_32px_1fr]">
                <div className="rounded-[12px] bg-[#f4f6f7] p-4">
                  <p className="text-[11px] font-black uppercase tracking-[0.07em] text-[#5c6a73]">We paid {first}</p>
                  <p className="mt-1 text-[38px] font-black leading-none tracking-tight tabular-nums">{usd(paidTotal)}</p>
                  <p className="mt-1 text-xs font-bold text-[#5c6a73]">{payParts.join(" + ")}</p>
                </div>
                <span className="hidden items-center justify-center text-2xl font-black text-steel-300 md:flex">+</span>
                <div className="rounded-[12px] bg-[#f4f6f7] p-4">
                  <p className="text-[11px] font-black uppercase tracking-[0.07em] text-[#5c6a73]">Supplies used</p>
                  <p className="mt-1 text-[38px] font-black leading-none tracking-tight tabular-nums">{usd(supplyTotal)}</p>
                  <p className="mt-1 text-xs font-bold text-[#5c6a73]">
                    {used.length ? used.map((supply) => `${supply.qty} ${supply.name.toLowerCase()} ${usd(supply.cost)}`).join(" · ") : "none logged this week"}
                  </p>
                </div>
                <span className="hidden items-center justify-center text-2xl font-black text-steel-300 md:flex">→</span>
                <div className="rounded-[12px] bg-[#eaf4ee] p-4">
                  <p className="text-[11px] font-black uppercase tracking-[0.07em] text-[#3f7a55]">Product made</p>
                  <p className="mt-1 text-[38px] font-black leading-none tracking-tight tabular-nums text-[#1d5733]">{usd(product)}</p>
                  <p className="mt-1 text-xs font-bold text-[#3f7a55]">{pallets.toLocaleString("en-US")} pallets at sale price</p>
                </div>
              </div>

              <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-[12px] bg-gradient-to-r from-[#2a6b40] to-[#3d8b57] px-4 py-3 text-white">
                <b className="text-[28px] font-black tabular-nums">{usd2(ratio)}</b>
                <span className="text-sm font-bold leading-snug">
                  in product for every $1 spent on {first} (pay + supplies)
                  <br />
                  <span className="opacity-85">
                    Left for the company after {first}&apos;s costs: <b className="text-base">{usd(left)}</b>
                  </span>
                </span>
                <span className="ml-auto hidden gap-1 sm:flex" aria-hidden>
                  {Array.from({ length: Math.min(12, Math.max(1, Math.round(ratio))) }, (_value, index) => (
                    <i key={index} className={`block h-6 w-3 rounded-[3px] ${index === 0 ? "bg-[#ffd166]" : "bg-white/90"}`} />
                  ))}
                </span>
              </div>

              <p className="mt-5 text-[11px] font-black uppercase tracking-[0.08em] text-steel-600">Where each dollar of product goes</p>
              <div className="mt-2 flex h-10 overflow-hidden rounded-[10px] bg-steel-100 text-xs font-black text-white">
                <div className="flex items-center justify-center whitespace-nowrap" style={{ width: pct(share(paidTotal)), background: PAY }}>
                  <span className="hidden sm:inline">{share(paidTotal) > 0.08 ? `Pay ${pct(share(paidTotal))}` : ""}</span>
                </div>
                {used.map((supply, index) => (
                  <div key={supply.id} title={supply.name} style={{ width: pct(share(supply.cost)), background: SUPPLY_COLORS[index % SUPPLY_COLORS.length] }} />
                ))}
                {left > 0 && (
                  <div className="flex items-center justify-center whitespace-nowrap" style={{ width: pct(share(left)), background: "#2a6b40" }}>
                    Left for the company · {pct(share(left))}
                  </div>
                )}
              </div>
              <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                <div className="rounded-[10px] border border-[#e8edf0] px-3 py-2">
                  <p className="flex items-center gap-1.5 text-[11px] font-black uppercase tracking-wide text-steel-700"><i className="h-2.5 w-2.5 rounded-[3px]" style={{ background: PAY }} />Pay</p>
                  <p className="text-xl font-black tabular-nums">{usd(paidTotal)}</p>
                  <p className="text-xs font-bold text-steel-500">{usd2(perPallet(paidTotal))} per pallet</p>
                </div>
                {used.map((supply, index) => (
                  <div key={supply.id} className="rounded-[10px] border border-[#e8edf0] px-3 py-2">
                    <p className="flex items-center gap-1.5 text-[11px] font-black uppercase tracking-wide text-steel-700">
                      <i className="h-2.5 w-2.5 rounded-[3px]" style={{ background: SUPPLY_COLORS[index % SUPPLY_COLORS.length] }} />
                      {supply.name}
                    </p>
                    <p className="text-xl font-black tabular-nums">{usd(supply.cost)}</p>
                    <p className="text-xs font-bold text-steel-500">
                      {supply.qty} {supply.unit}
                      {supply.qty === 1 ? "" : "s"} · {cents(perPallet(supply.cost))} per pallet
                    </p>
                  </div>
                ))}
                <div className="rounded-[10px] border border-[#e8edf0] px-3 py-2">
                  <p className="flex items-center gap-1.5 text-[11px] font-black uppercase tracking-wide text-steel-700"><i className="h-2.5 w-2.5 rounded-[3px] bg-[#2a6b40]" />Left for the company</p>
                  <p className={`text-xl font-black tabular-nums ${left < 0 ? "text-[#b42318]" : ""}`}>{usd(left)}</p>
                  <p className="text-xs font-bold text-steel-500">{usd2(perPallet(left))} per pallet</p>
                </div>
              </div>

              <div className="mt-5 grid gap-5 lg:grid-cols-[1.25fr_1fr]">
                <div>
                  <p className="text-[11px] font-black uppercase tracking-[0.08em] text-steel-600">What was made, at sale price</p>
                  <table className="mt-2 w-full text-sm">
                    <thead>
                      <tr className="border-b border-[#e8edf0] text-[10.5px] font-black uppercase tracking-wide text-steel-500">
                        <th className="py-1.5 text-left">Pallet</th>
                        <th className="py-1.5 text-right">Qty</th>
                        <th className="py-1.5 text-right">Sale price</th>
                        <th className="py-1.5 text-right">Product value</th>
                      </tr>
                    </thead>
                    <tbody className="font-bold tabular-nums">
                      {priced.filter((group) => group.qty !== 0).map((group) => (
                        <tr key={group.label} className="border-b border-steel-50">
                          <td className="py-2 text-left font-black">
                            <i className="mr-2 inline-block h-2.5 w-2.5 rounded-full align-middle" style={{ background: group.color }} />
                            {group.label}
                          </td>
                          <td className="py-2 text-right">{group.qty.toLocaleString("en-US")}</td>
                          <td className="py-2 text-right">{group.price != null ? usd2(group.price) : <span className="text-amber-700">not set</span>}</td>
                          <td className="py-2 text-right">{group.price != null ? usd(group.qty * group.price) : "—"}</td>
                        </tr>
                      ))}
                      {rejects !== 0 && (
                        <tr className="border-b border-steel-50 text-[#b42318]">
                          <td className="py-2 text-left font-black">
                            <i className="mr-2 inline-block h-2.5 w-2.5 rounded-full bg-[#b42318] align-middle" />
                            Rejects
                          </td>
                          <td className="py-2 text-right">−{rejects.toLocaleString("en-US")}</td>
                          <td className="py-2 text-right" title="Average sale price of this week's pallets">{usd2(avgPrice)}</td>
                          <td className="py-2 text-right">−{usd(rejectValue)}</td>
                        </tr>
                      )}
                      <tr className="border-t-2 border-steel-900 font-black">
                        <td className="py-2 text-left">Total</td>
                        <td className="py-2 text-right">{pallets.toLocaleString("en-US")}</td>
                        <td />
                        <td className="py-2 text-right">{usd(product)}</td>
                      </tr>
                    </tbody>
                  </table>
                  {missing.length > 0 && (
                    <p className="mt-2 text-xs font-bold text-amber-700">No sale price yet for {missing.join(", ")}, so they aren&apos;t counted in Product made.</p>
                  )}
                </div>
                <div>
                  <p className="text-[11px] font-black uppercase tracking-[0.08em] text-steel-600">Per pallet</p>
                  <div className="mt-2 grid gap-2">
                    <div className="flex items-center justify-between rounded-[10px] border border-[#e8edf0] px-3 py-2.5">
                      <span className="text-xs font-black text-steel-700">Product value per pallet</span>
                      <b className="text-xl font-black text-[#1d5733]">{usd2(perPallet(product))}</b>
                    </div>
                    <div className="flex items-center justify-between rounded-[10px] border border-[#e8edf0] px-3 py-2.5">
                      <span className="text-xs font-black text-steel-700">Our cost per pallet (pay + supplies)</span>
                      <b className="text-xl font-black">{usd2(perPallet(spent))}</b>
                    </div>
                    <div className="flex items-center justify-between rounded-[10px] border border-[#e8edf0] px-3 py-2.5">
                      <span className="text-xs font-black text-steel-700">Nails per pallet</span>
                      <b className="text-xl font-black">
                        {npp != null ? npp.toFixed(1) : "—"} <span className="text-xs font-bold text-steel-500">goal {nppGoal}</span>
                      </b>
                    </div>
                    <div className="flex items-center justify-between rounded-[10px] bg-[#17222b] px-3 py-2.5 text-white">
                      <span className="text-xs font-black text-[#b8c4cb]">Left for the company per pallet</span>
                      <b className={`text-xl font-black ${left < 0 ? "text-[#ff9b8f]" : "text-[#7fd69c]"}`}>{usd2(perPallet(left))}</b>
                    </div>
                  </div>
                </div>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
