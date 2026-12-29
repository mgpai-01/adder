import { NextResponse } from "next/server";
import { requireCaller } from "@/lib/apiAuth";
import { defaultSupplyTypes } from "@/lib/data";

export const dynamic = "force-dynamic";

// Supply prices over time (lib/supplyPrices), and pallet sale prices
// ("sale:<grade>" ids). Admins only: it's all money.
// GET → every price change. POST {supplyTypeId, unitCost, effectiveFrom} →
// sets the price from that day on (replacing a change already on that day).

const MISSING_TABLE = "Supply prices can't be saved yet — run supabase/supply-prices-migration.sql in Supabase.";

export async function GET(request: Request) {
  const check = await requireCaller(request, ["admin"]);
  if (!check.ok) return NextResponse.json({ error: check.error }, { status: check.status });
  const { data, error } = await check.supabase.from("supply_prices").select("supply_type_id, effective_from, unit_cost");
  if (error) return NextResponse.json({ ok: true, prices: [], note: MISSING_TABLE });
  return NextResponse.json({
    ok: true,
    prices: (data ?? []).map((row) => ({ supplyTypeId: String(row.supply_type_id), effectiveFrom: String(row.effective_from).slice(0, 10), unitCost: Number(row.unit_cost) }))
  });
}

export async function POST(request: Request) {
  const check = await requireCaller(request, ["admin"]);
  if (!check.ok) return NextResponse.json({ error: check.error }, { status: check.status });
  const body = (await request.json().catch(() => null)) as { supplyTypeId?: string; unitCost?: number; effectiveFrom?: string } | null;
  const supplyTypeId = String(body?.supplyTypeId ?? "");
  const unitCost = Number(body?.unitCost);
  const effectiveFrom = String(body?.effectiveFrom ?? "");
  // Pallet sale prices ride in the same table as "sale:<grade>" (lib/supplyPrices).
  const isSalePrice = /^sale:[^\n]{1,60}$/.test(supplyTypeId);
  if (!isSalePrice && !defaultSupplyTypes.some((supply) => supply.id === supplyTypeId)) return NextResponse.json({ error: "Unknown supply" }, { status: 400 });
  if (!Number.isFinite(unitCost) || unitCost < 0 || unitCost > 100000) return NextResponse.json({ error: "Enter a price of $0 or more" }, { status: 400 });
  // Any real day, as YYYY-MM-DD (the price holds from that day on).
  if (!/^\d{4}-\d{2}-\d{2}$/.test(effectiveFrom) || Number.isNaN(Date.parse(`${effectiveFrom}T12:00:00`))) {
    return NextResponse.json({ error: "Pick a start date" }, { status: 400 });
  }
  const { error } = await check.supabase.from("supply_prices").upsert({
    supply_type_id: supplyTypeId,
    effective_from: effectiveFrom,
    unit_cost: Math.round(unitCost * 100) / 100,
    updated_at: new Date().toISOString(),
    updated_by: check.userId
  });
  if (error) return NextResponse.json({ error: /relation|does not exist|schema cache/i.test(error.message) ? MISSING_TABLE : error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}
