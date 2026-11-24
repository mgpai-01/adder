"use client";

// Loads the supply price list for admins (lib/supplyPrices) and tells the app
// to redraw supply costs: the "mgp-supply-prices" window event.
import { authedFetch } from "./auth";
import { setSupplyPriceBook, type SupplyPrice } from "./supplyPrices";

export const SUPPLY_PRICES_EVENT = "mgp-supply-prices";

export async function loadSupplyPrices(): Promise<string> {
  try {
    const response = await authedFetch("/api/supply-prices");
    const result = (await response.json()) as { ok?: boolean; prices?: SupplyPrice[]; note?: string };
    if (!response.ok || !result.ok) return "";
    setSupplyPriceBook(result.prices ?? []);
    window.dispatchEvent(new Event(SUPPLY_PRICES_EVENT));
    return result.note ?? "";
  } catch {
    return "";
  }
}

export async function saveSupplyPrice(price: SupplyPrice): Promise<string | null> {
  try {
    const response = await authedFetch("/api/supply-prices", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(price)
    });
    const result = (await response.json().catch(() => ({}))) as { ok?: boolean; error?: string };
    if (!response.ok || !result.ok) return result.error || `Couldn't save (${response.status}).`;
    await loadSupplyPrices();
    return null;
  } catch {
    return "Couldn't reach the server — check the connection.";
  }
}
