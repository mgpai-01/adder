import { NextResponse } from "next/server";
import { isCloudEntriesConfigured, readCloudEntriesSummary } from "@/lib/cloudEntries";
import { readLocalEntries } from "@/lib/localEntries";
import { isCloudRosterConfigured, readCloudEmployeesSummary, withoutDeleted } from "@/lib/cloudEmployees";
import { readLocalSettings } from "@/lib/localSettings";
import { getSupabaseServerClient } from "@/lib/supabase";
import { employees as seedEmployees } from "@/lib/data";
import type { PalletType } from "@/lib/types";

// Who has a face to show: an uploaded photo (photoPath is set with every
// upload) or one of the photos shipped with the app.
const seedNameKey = (name: string) => name.toLowerCase().replace(/\./g, "").replace(/\s+/g, " ").trim();
const seedPhotoIds = new Set(seedEmployees.filter((employee) => employee.photoDataUrl).map((employee) => employee.id));
const seedPhotoNames = new Set(seedEmployees.filter((employee) => employee.photoDataUrl).map((employee) => seedNameKey(employee.name)));

export const dynamic = "force-dynamic";

// The one endpoint the wall display may read without signing in.
//
// Everything else requires a session. This exists because the live board hangs
// on a wall where the crew can already see it, so its contents are not secret —
// but the endpoints it used to call returned far more than it draws. This
// returns strictly what the board renders: who, which yard, and how many
// pallets. No rates, no pay, no hours, no clock times, no notes.
export async function GET() {
  const [entriesRaw, employeesRaw, settings] = await Promise.all([
    isCloudEntriesConfigured() ? readCloudEntriesSummary() : readLocalEntries(),
    isCloudRosterConfigured() ? readCloudEmployeesSummary().then(withoutDeleted) : Promise.resolve([]),
    readLocalSettings()
  ]);

  const entries = entriesRaw.map((entry) => ({
    id: entry.id,
    date: entry.date,
    employeeId: entry.employeeId,
    locationId: entry.locationId,
    shift: entry.shift,
    lines: (entry.lines ?? []).map((line) => ({ palletTypeId: line.palletTypeId, quantity: line.quantity })),
    createdAt: entry.createdAt
  }));

  const employees = employeesRaw.map((employee) => ({
    id: employee.id,
    name: employee.name,
    locationId: employee.locationId,
    shift: employee.shift,
    // Lets the leaderboard list who hasn't made pallets yet (active
    // repairers only — not supervisors, admins or the counter).
    active: employee.active,
    role: employee.role,
    // A small link to the face instead of the photo itself, so the board's
    // refresh stays light. The version changes when a new photo is uploaded.
    photoDataUrl:
      employee.photoPath || seedPhotoIds.has(employee.id) || seedPhotoNames.has(seedNameKey(employee.name))
        ? `/api/board/photo/${encodeURIComponent(employee.id)}?v=${encodeURIComponent(employee.photoPath || "seed")}`
        : undefined
  }));

  // Pallet types without the rate columns — the board needs the names to label
  // its columns and the category to tell a QC deduction from production.
  let palletTypes: Array<Pick<PalletType, "id" | "code" | "description" | "category" | "active">> = [];
  const supabase = getSupabaseServerClient();
  if (supabase) {
    const { data } = await supabase
      .from("pallet_types")
      .select("id, code, description, category, active")
      .order("category", { ascending: true })
      .order("code", { ascending: true });
    palletTypes = (data ?? []).map((row) => ({
      id: row.id as string,
      code: row.code as string,
      description: (row.description as string | null) ?? "",
      category: row.category as PalletType["category"],
      active: row.active as boolean
    }));
  }

  return NextResponse.json({
    entries,
    employees,
    palletTypes,
    // Only the production goal — the board draws progress bars from it. Wage and
    // overtime settings stay behind a session.
    settings: { dailyProductionGoal: settings.dailyProductionGoal }
  });
}
