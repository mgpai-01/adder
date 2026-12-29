"use client";

import {
  AlignJustify,
  BarChart3,
  Building2,
  CalendarDays,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  Columns2,
  Database,
  Download,
  ExternalLink,
  Edit2,
  Eye,
  Factory,
  FileSpreadsheet,
  Filter,
  ImagePlus,
  LayoutGrid,
  Loader2,
  LogOut,
  MapPin,
  Maximize2,
  Moon,
  Plus,
  RotateCcw,
  RotateCw,
  Save,
  Search,
  ShieldCheck,
  Sun,
  Trash2,
  Truck,
  UserRound,
  X,
  ZoomIn,
  ZoomOut
} from "lucide-react";
import type { ReactNode } from "react";
import { createContext, Fragment, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis
} from "recharts";
import {
  defaultPalletTypes,
  defaultSupplyTypes,
  supplySalesTaxRate,
  employees as defaultEmployees,
  locations as defaultLocations,
  palletCategories,
  payrollSettings,
  shifts as defaultShifts,
  timeOptions,
  yardPalletIds,
  yardRank
} from "@/lib/data";
import { calculateEntry, calculateWeeklyBonus, compareByLastName, correctedEntryDate, currency, findMisdatedEntries, getWeekKey, wholeNumber } from "@/lib/payroll";
import { authedFetch, getAccessToken, roleLabels, roleViews, useAuth } from "@/lib/auth";
import { useFleetStatus, useSamsaraAccess } from "@/lib/fleetHooks";
import YardAlertBell from "@/components/YardAlertBell";
import { normalizeExcelValue, parseCsvGrid, parseTimecardGrid, type ImportedBlock } from "@/lib/hoursImport";
import { LanguageProvider, translate, useT, type Language } from "@/lib/i18n";
import type { ChangeLogEntry } from "@/lib/cloudChangeLog";
import AuthGate from "@/components/AuthGate";
import DropZone from "@/components/DropZone";
import CalendarField, { type DateSelection } from "@/components/CalendarField";
import { supplyCostFor, supplyPriceOn } from "@/lib/supplyPrices";
import { loadSupplyPrices, SUPPLY_PRICES_EVENT } from "@/lib/supplyPricesClient";
import SupplyPriceEditor from "@/components/SupplyPriceEditor";
import { LoadingSeal } from "@/components/LoadingLogo";
import dynamic from "next/dynamic";
import ProductionSummary from "@/components/ProductionSummary";
import GradeTotals from "@/components/GradeTotals";
import LoadsByYard, { type YardLoads } from "@/components/LoadsByYard";
import CompanyValue from "@/components/CompanyValue";
import { GRADE_ORDER, gradeColor, gradeGroupLabel, gradeGroups, gradeRowsFor } from "@/lib/gradeTotals";
// Leaflet touches window, so the fleet map only loads in the browser — and only
// when the Fleet tab is opened.
const FleetMap = dynamic(() => import("@/components/FleetMap"), { ssr: false });
import type { TimecardSheet } from "@/lib/amgTime";
import type { BreakProfile, CountSheet, CountSheetStatus, DailyEntry, Employee, EntryPhase, Location, PalletCategory, PalletType, PayrollSettings, ProductionLine, Role, Shift, SupplyLine, SupplyType } from "@/lib/types";

// The AMG hours sync/import buttons on Payroll are parked until the team is
// ready to use them. All the plumbing stays live behind the scenes (API
// routes, AMG client, preview modal); set this to true to show them again.
const AMG_HOURS_SYNC_UI = false;
const entryStorageKey = "mgp-daily-entries-v2";
const countSheetStorageKey = "mgp-count-sheets-v1";
const palletStorageKey = "mgp-pallet-types-v2";
const employeeStorageKey = "mgp-employees-v2";
const locationStorageKey = "mgp-locations-v2";
const shiftStorageKey = "mgp-shifts-v2";
const payrollSettingsStorageKey = "mgp-payroll-settings-v1";
// The calendar date in the LOCAL time zone. Using toISOString() here would give
// the UTC date, which rolls over to tomorrow in the late afternoon on the West
// Coast — so an entry started Saturday evening defaulted to Sunday and dropped
// out of the Mon–Sat grid. getFullYear/getMonth/getDate read local time.
function formatLocalDate(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}
const today = formatLocalDate(new Date());

// Photos shipped with the app keyed by employee id. Used to fill in a face for
// rosters loaded from the cloud/local storage that predate the photos, without
// overwriting a photo an admin has set themselves.
const seedPhotoById = new Map(
  defaultEmployees.filter((employee) => employee.photoDataUrl).map((employee) => [employee.id, employee.photoDataUrl!])
);
function withSeedPhotos(list: Employee[]): Employee[] {
  return list.map((employee) =>
    employee.photoDataUrl ? employee : { ...employee, photoDataUrl: seedPhotoById.get(employee.id) }
  );
}

// The roster used to gain a second copy of a person under a fresh "mgp-…" id
// whenever the one-time reconcile ran before the cloud roster had loaded, so
// the same name shows up twice (the duplicate having no seed photo, since
// photos are keyed by the original id). Collapse same-name records to one.
const rosterNameKey = (name: string) => name.toLowerCase().replace(/\./g, "").replace(/\s+/g, " ").trim();
const defaultEmployeeIds = new Set(defaultEmployees.map((employee) => employee.id));
// Which of two records for the same person to keep: the one the rest of the app
// already knows about (original id / seed photo), then whichever carries more
// detail, so nothing an admin filled in is lost by collapsing.
function preferredEmployee(a: Employee, b: Employee): Employee {
  const score = (employee: Employee) =>
    (defaultEmployeeIds.has(employee.id) ? 4 : 0) +
    (employee.photoDataUrl ? 2 : 0) +
    (employee.station ? 1 : 0);
  return score(b) > score(a) ? b : a;
}
// Returns the collapsed roster plus a map from each dropped duplicate id to the
// id that was kept, so production saved against a duplicate still resolves to
// the right person instead of showing a raw id.
function dedupeEmployees(list: Employee[]): { employees: Employee[]; aliasById: Map<string, string> } {
  const keptByName = new Map<string, Employee>();
  for (const employee of list) {
    const key = rosterNameKey(employee.name);
    const existing = keptByName.get(key);
    keptByName.set(key, existing ? preferredEmployee(existing, employee) : employee);
  }
  const aliasById = new Map<string, string>();
  for (const employee of list) {
    const kept = keptByName.get(rosterNameKey(employee.name))!;
    if (kept.id !== employee.id) aliasById.set(employee.id, kept.id);
  }
  return { employees: Array.from(keptByName.values()), aliasById };
}
// Maps an old/default pallet id to the slug of its code+description, so entries
// saved under a built-in default id (e.g. "stacker-grade-a-1") still resolve to
// the current pallet with that code+description after pallets were re-created
// with new (cloud) ids.
const defaultLabelSlugById = new Map(defaultPalletTypes.map((pallet) => [pallet.id, slugify(`${pallet.code} ${pallet.description}`)]));
const legacyPalletTypeAliases: Record<string, string> = {
  ...Object.fromEntries(defaultPalletTypes.map((pallet) => [pallet.id, defaultLabelSlugById.get(pallet.id)!])),
  "no-1": defaultLabelSlugById.get("stacker-grade-a-1") ?? "stacker-grade-a-1",
  "no-2": defaultLabelSlugById.get("stacker-grade-b-2") ?? "stacker-grade-b-2"
};

type View = "entry" | "count-sheets" | "production-grid" | "dashboard" | "live-yards" | "fleet" | "payroll" | "cloud" | "users" | "settings";
type AdminTab = "settings" | "pallets" | "employees" | "locations";

type EntryForm = Omit<DailyEntry, "id" | "createdAt">;

const emptyEmployee: Omit<Employee, "id"> = {
  name: "",
  locationId: "fontana",
  shift: "AM",
  active: true,
  role: "employee",
  notes: "",
  photoDataUrl: ""
};

const emptyPallet: Omit<PalletType, "id"> = {
  code: "",
  description: "",
  // New items default to "Custom" so they show up in EVERY yard's entry grid.
  // Yards with a fixed menu (Citrus/Mesa) only show their fixed pallets plus
  // "Custom" ones, so a new item saved under any other category would appear in
  // Fontana but silently never in Citrus/Mesa. (Pick a specific category in the
  // form only when adding a standard, yard-specific pallet.)
  category: "Custom",
  rate: 0,
  active: true,
  photoUrl: "",
  bilingualLabel: "",
  customerRateNote: "",
  locationRateNote: ""
};

function createLines(palletTypes: PalletType[]): ProductionLine[] {
  return palletTypes.map((pallet) => ({ palletTypeId: pallet.id, quantity: 0 }));
}

// Normalize a name for comparison (case/spacing/punctuation-insensitive).
function normName(name: string): string {
  return name.toLowerCase().replace(/\./g, "").replace(/\s+/g, " ").trim();
}

// Best-effort human name for an employee id when we can't find the record:
// "mgp-maria-reyes" -> "maria reyes". Used to match saved entries to repairers
// even when their roster id changed (e.g. entries saved under "maria-reyes"
// while the dropdown now uses "mgp-maria-reyes").
function slugToName(id: string): string {
  return id.replace(/^mgp-/, "").replace(/-/g, " ");
}

const PHASE_COUNT = 3;

// Time window each phase covers, shown alongside the phase number.
const PHASE_TIMES = ["6–9 AM", "9 AM–12:30 PM", "12:30–3:30 PM"];

function createPhases(): EntryPhase[] {
  return Array.from({ length: PHASE_COUNT }, () => ({ amount: 0, bypassed: false, lines: [] as ProductionLine[], notes: "" }));
}

// All photos on a phase, combining the legacy single photo with the array.
function phasePhotos(phase?: EntryPhase): string[] {
  const list = [...(phase?.photoDataUrls ?? [])];
  if (phase?.photoDataUrl && !list.includes(phase.photoDataUrl)) list.unshift(phase.photoDataUrl);
  return list.filter(Boolean);
}

// Make a stored photo path openable from a spreadsheet: absolute and data URLs
// are left as-is; a site-relative "/uploads/..." path gets the current origin
// so the link still works when opened outside the app.
function absolutePhotoUrl(url: string): string {
  if (!url || url.startsWith("http") || url.startsWith("data:")) return url;
  if (typeof window !== "undefined") return `${window.location.origin}${url}`;
  return url;
}

// Spreadsheet-friendly text for a photo: a clickable URL, or a short note for
// the legacy embedded (base64) photos that can't be linked.
function photoCellText(url: string): string {
  return url.startsWith("data:") ? "Embedded photo (view in app)" : absolutePhotoUrl(url);
}

// Always return exactly PHASE_COUNT phases, filling any that are missing. The
// legacy single photo is folded into the photo array so everything downstream
// only has to look at `photoDataUrls`.
function normalizePhases(phases?: EntryPhase[]): EntryPhase[] {
  const base = createPhases();
  (phases ?? []).slice(0, PHASE_COUNT).forEach((phase, index) => {
    base[index] = {
      amount: Number(phase?.amount) || 0,
      bypassed: Boolean(phase?.bypassed),
      photoDataUrls: phasePhotos(phase),
      notes: typeof phase?.notes === "string" ? phase.notes : "",
      lines: (phase?.lines ?? []).map((line) => ({
        palletTypeId: line.palletTypeId,
        quantity: Number(line.quantity) || 0,
        ...(Array.isArray(line.parts) && line.parts.length > 1 ? { parts: line.parts.map(Number) } : {})
      }))
    };
  });
  return base;
}

// Sum per-pallet quantities across a set of line arrays into one list.
function sumLines(lineSets: (ProductionLine[] | undefined)[]): ProductionLine[] {
  const map = new Map<string, number>();
  const partsByPallet = new Map<string, number[]>();
  lineSets.forEach((lines) =>
    (lines ?? []).forEach((line) => {
      map.set(line.palletTypeId, (map.get(line.palletTypeId) ?? 0) + Number(line.quantity || 0));
      if (Array.isArray(line.parts) && line.parts.length) {
        partsByPallet.set(line.palletTypeId, [...(partsByPallet.get(line.palletTypeId) ?? []), ...line.parts]);
      }
    })
  );
  return Array.from(map, ([palletTypeId, quantity]) => {
    const parts = partsByPallet.get(palletTypeId);
    return parts && parts.length > 1 ? { palletTypeId, quantity, parts } : { palletTypeId, quantity };
  });
}

// The day's full pallet list is the sum of every phase's lines.
function aggregatePhaseLines(phases: EntryPhase[]): ProductionLine[] {
  return sumLines(phases.map((phase) => phase.lines)).filter((line) => line.quantity !== 0);
}

// Net pallets for a phase: produced pallets minus QC-deduction lines (a quality
// reduction subtracts from the count rather than adding to it).
function phasePalletCount(phase: EntryPhase, palletTypes: PalletType[]): number {
  return (phase.lines ?? []).reduce((total, line) => {
    const palletType = findPalletType(palletTypes, line.palletTypeId);
    if (palletType?.category === "QC Deductions") return total - Number(line.quantity || 0);
    return total + Number(line.quantity || 0);
  }, 0);
}

// QC-deduction pallet count for a phase (shown separately as a negative).
function phaseQcCount(phase: EntryPhase, palletTypes: PalletType[]): number {
  return (phase.lines ?? []).reduce((total, line) => {
    const palletType = findPalletType(palletTypes, line.palletTypeId);
    if (palletType?.category !== "QC Deductions") return total;
    return total + Number(line.quantity || 0);
  }, 0);
}

// Merge one or more saved entries (same repairer/day) into a single set of
// phases: per-phase lines are summed, a phase is bypassed if any entry bypassed
// it, and the first photo wins. Legacy entries that stored a single aggregate
// `lines` (no per-phase breakdown) have those quantities seeded into Phase 1.
function combinePhases(entries: DailyEntry[], palletTypes: PalletType[]): EntryPhase[] {
  const base = createPhases();
  const phases = base.map((_basePhase, index) => {
    const lineSets: (ProductionLine[] | undefined)[] = [];
    let bypassed = false;
    const photoDataUrls: string[] = [];
    const noteParts: string[] = [];
    entries.forEach((entry) => {
      const phs = normalizePhases(entry.phases);
      const phase = phs[index];
      const entryHasPhaseLines = phs.some((p) => (p.lines ?? []).length > 0);
      if ((phase.lines ?? []).length > 0) lineSets.push(phase.lines);
      else if (index === 0 && !entryHasPhaseLines) lineSets.push(entry.lines);
      bypassed = bypassed || phase.bypassed;
      phasePhotos(phase).forEach((photo) => {
        if (!photoDataUrls.includes(photo)) photoDataUrls.push(photo);
      });
      const entryHasPhaseNotes = phs.some((p) => (p.notes ?? "").trim().length > 0);
      // Legacy entries stored one note at the day level; surface it on Phase 1
      // so older notes aren't lost now that notes live per phase.
      const note = ((phase.notes ?? "").trim() || (index === 0 && !entryHasPhaseNotes ? (entry.notes ?? "").trim() : "")).trim();
      if (note && !noteParts.includes(note)) noteParts.push(note);
    });
    const lines = sumLines(lineSets).filter((line) => line.quantity !== 0);
    return { amount: 0, bypassed, photoDataUrls, notes: noteParts.join("\n"), lines };
  });
  return phases.map((phase) => ({ ...phase, amount: phasePalletCount(phase, palletTypes) }));
}

// Everything attached to each phase across the given entries: photos taken on
// the phase itself, plus any count sheet linked to those entries. Count sheets
// carry no phase, so they are placed by upload time (before 9 = Phase 1,
// 9–12:30 = Phase 2, 12:30 on = Phase 3). Shared by the week strip on each
// repairer card and the single-day breakdown, so both agree on what is done.
function buildPhaseView(entries: DailyEntry[], countSheets: CountSheet[], palletTypes: PalletType[]) {
  const phases = combinePhases(entries, palletTypes);
  const sheets = Array.from(
    new Map(entries.flatMap((entry) => getLinkedCountSheets(countSheets, entry)).map((sheet) => [sheet.id, sheet])).values()
  );
  const photos: string[][] = Array.from({ length: PHASE_COUNT }, () => []);
  phases.forEach((phase, index) => {
    if (index < PHASE_COUNT) photos[index].push(...phasePhotos(phase));
  });
  sheets.forEach((sheet) => {
    const uploaded = new Date(sheet.uploadTime);
    const minutes = uploaded.getHours() * 60 + uploaded.getMinutes();
    const index = Number.isNaN(minutes) ? PHASE_COUNT - 1 : minutes < 9 * 60 ? 0 : minutes < 12 * 60 + 30 ? 1 : 2;
    sheet.photos.forEach((photo) => photos[index].push(photo.url));
  });
  // A sheet can be linked to the entry and also attached to the phase.
  const deduped = photos.map((list) => Array.from(new Set(list)));
  const hasPhoto = (index: number) => deduped[index].length > 0 || Boolean(phases[index]?.bypassed);
  // Phase 3 is the end-of-day wrap-up, so completing it settles 1 and 2 too.
  const phase3Done = hasPhoto(PHASE_COUNT - 1);
  return {
    phases,
    photos: deduped,
    isDone: (index: number) => phase3Done || hasPhoto(index)
  };
}

// True once a phase has pallets entered, a photo, or has been bypassed.
function isPhaseDone(phase: EntryPhase): boolean {
  return phase.bypassed || phase.amount > 0 || (phase.lines ?? []).length > 0 || phasePhotos(phase).length > 0;
}

// The highest phase number that has been completed (0 = none yet).
function lastPhaseDone(phases: EntryPhase[]): number {
  let last = 0;
  phases.forEach((phase, index) => {
    if (isPhaseDone(phase)) last = index + 1;
  });
  return last;
}

// Toggle the Shift / Clock In / Clock Out / Hours / Break-Lunch row on the Daily
// Production Grid. Hidden for now per request, but kept here so it can be turned
// back on by flipping this to true (the form still tracks sensible defaults).
const SHOW_TIME_FIELDS = false;

// Per-yard pallet menus live in lib/data so the entry grid and live board share
// the same lists (imported as `yardPalletIds`).

// Returns the pallets a given yard makes, in the right order. Yards not listed
// in yardPalletIds (e.g. Fontana) get the full list unchanged. Custom pallets
// aren't part of any yard's fixed PDF list, so they're appended to every yard
// — add a Custom pallet once and it shows up everywhere for entry.
function palletsForYard(palletTypes: PalletType[], locationId: string): PalletType[] {
  // Anything an admin added shows for EVERY yard, whatever category was picked
  // when it was created. Custom-category pallets keep their old behavior, and
  // any pallet that is neither a built-in nor on a yard's fixed PDF list is by
  // definition admin-added — before this, picking a category like "Repair" on
  // a new item quietly kept it Sultana-only.
  const builtInIds = new Set(defaultPalletTypes.map((pallet) => pallet.id));
  const fixedListIds = new Set(Object.values(yardPalletIds).flat());
  const everywherePallets = palletTypes.filter(
    (pallet) => pallet.active && (pallet.category === "Custom" || (!builtInIds.has(pallet.id) && !fixedListIds.has(pallet.id)))
  );
  const allowed = yardPalletIds[locationId];
  let result: PalletType[];
  if (!allowed) {
    // Yards without a fixed list (e.g. Fontana) show every pallet in whatever
    // order they arrive from the cloud/defaults.
    result = [...palletTypes];
  } else {
    // Match by the same flexible lookup the rest of the app uses (id, code, or
    // slug) so it works even when the stored pallets carry legacy/cloud IDs.
    const matched = allowed
      .map((id) => findPalletType(palletTypes, id))
      .filter((pallet): pallet is PalletType => Boolean(pallet));
    // If nothing matched (unexpected ID scheme), fall back to showing everything
    // rather than an empty grid.
    const base = matched.length > 0 ? matched : palletTypes;
    const extras = everywherePallets.filter((custom) => !base.some((pallet) => pallet.id === custom.id));
    result = [...base, ...extras];
  }
  // Always list OUTSIDE GRADE B #2 before OUTSIDE GRADE A #1 in the grid,
  // whatever order they come back from the cloud in. Only reorders when A is
  // currently ahead of B, so it's a no-op where they're already in that order.
  const gradeA = findPalletType(result, "outside-grade-a-1");
  const gradeB = findPalletType(result, "outside-grade-b-2");
  if (gradeA && gradeB) {
    const indexA = result.indexOf(gradeA);
    const indexB = result.indexOf(gradeB);
    if (indexA > -1 && indexB > -1 && indexA < indexB) {
      [result[indexA], result[indexB]] = [result[indexB], result[indexA]];
    }
  }
  return result;
}

function isManager(employee?: Employee): boolean {
  return employee?.role === "supervisor";
}

function rosterRoleName(role?: string): string {
  return role === "supervisor" ? "Yard Manager" : "Repairer";
}

// Build a human-readable summary of what changed on a profile, for the change log.
function describeEmployeeChanges(before: Employee, patch: Partial<Employee>, locations: Location[]): string {
  const locName = (id?: string) => locations.find((location) => location.id === id)?.name ?? id ?? "";
  const parts: string[] = [];
  if (patch.name !== undefined && patch.name !== before.name) parts.push(`name "${before.name}" → "${patch.name}"`);
  if (patch.role !== undefined && patch.role !== before.role) parts.push(`job title ${rosterRoleName(before.role)} → ${rosterRoleName(patch.role)}`);
  if (patch.locationId !== undefined && patch.locationId !== before.locationId) parts.push(`yard ${locName(before.locationId)} → ${locName(patch.locationId)}`);
  if (patch.shift !== undefined && patch.shift !== before.shift) parts.push(`shift ${before.shift} → ${patch.shift}`);
  if (patch.active !== undefined && patch.active !== before.active) parts.push(patch.active ? "set Active" : "set Inactive");
  if (patch.photoDataUrl !== undefined && patch.photoDataUrl !== before.photoDataUrl) parts.push(patch.photoDataUrl ? "updated photo" : "removed photo");
  if (patch.notes !== undefined && patch.notes !== before.notes) parts.push("updated notes");
  return parts.join(", ");
}

// Preferred default yard managers, promoted automatically when a yard has none.
const defaultManagerIds = new Set(["lupita-reyes", "marco", "axel"]);

// Guarantee every active yard has at least one Yard Manager. Yards that already
// have a manager are left untouched, so manual assignments are preserved.
function ensureYardManagers(list: Employee[], locationList: Location[]): Employee[] {
  const result = [...list];
  let changed = false;

  for (const location of locationList) {
    if (!location.active) continue;
    const atYard = result.filter((employee) => employee.locationId === location.id && employee.active);
    if (atYard.length === 0 || atYard.some(isManager)) continue;

    const target = atYard.find((employee) => defaultManagerIds.has(employee.id)) ?? atYard[0];
    const index = result.findIndex((employee) => employee.id === target.id);
    result[index] = { ...result[index], role: "supervisor" };
    changed = true;
  }

  return changed ? result : list;
}

// A repairer can end up with more than one entry for a date (split yards, or
// the old duplicate-save bug), so a day's supplies are summed across them the
// same way the pallet lines are aggregated.
// How many of one supply a set of entries records. Used per day and per week.
function supplyCount(entries: DailyEntry[], supplyTypeId: string): number {
  let total = 0;
  for (const entry of entries) {
    for (const line of entry.supplies ?? []) {
      if (line.supplyTypeId === supplyTypeId) total += Number(line.quantity || 0);
    }
  }
  return total;
}

// What the Pay PDF / Excel print when a person's AMG week is missing: the
// reason AMG gave on the grid, or — when it was never pulled — the nudge to
// refresh.
function amgMissingNote(error?: string): string {
  return error ? `AMG hours not loaded — ${error}` : "AMG hours not loaded — refresh bonuses and export again";
}

// For the rare places that build raw HTML for a popup tab (document.write):
// anything user-editable that lands in that string must go through here.
function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

// Nails-per-pallet verdict: at or under the goal is good, at or over the high
// mark is too high, in between is worth watching. The numbers are adjustable
// in Admin → Payroll settings (defaults: 18 and 19).
function nppTone(npp: number, goal: number, high: number): "good" | "watch" | "bad" {
  return npp <= goal ? "good" : npp < high ? "watch" : "bad";
}
const nppToneText: Record<ReturnType<typeof nppTone>, string> = {
  good: "text-workshop-700",
  watch: "text-amber-700",
  bad: "text-red-700"
};
const nppToneChip: Record<ReturnType<typeof nppTone>, string> = {
  good: "bg-workshop-100 text-workshop-700",
  watch: "bg-amber-100 text-amber-700",
  bad: "bg-red-100 text-red-700"
};
const nppToneBar: Record<ReturnType<typeof nppTone>, string> = {
  good: "bg-workshop-500",
  watch: "bg-amber-500",
  bad: "bg-red-600"
};
const nppToneLabel: Record<ReturnType<typeof nppTone>, string> = {
  good: "Good",
  watch: "Watch",
  bad: "Too high"
};

function sumSupplyLines(entries: DailyEntry[]): SupplyLine[] {  const totals = new Map<string, number>();
  for (const entry of entries) {
    for (const line of entry.supplies ?? []) {
      totals.set(line.supplyTypeId, (totals.get(line.supplyTypeId) ?? 0) + Number(line.quantity || 0));
    }
  }
  return [...totals].map(([supplyTypeId, quantity]) => ({ supplyTypeId, quantity }));
}

function createBlankForm(palletTypes: PalletType[], employeeList: Employee[]): EntryForm {
  const firstRepairer =
    employeeList.find((employee) => employee.active && !isManager(employee)) ??
    employeeList.find((employee) => employee.active) ??
    employeeList[0];
  const locationId = firstRepairer?.locationId ?? "fontana";
  const firstManager = employeeList.find(
    (employee) => employee.active && isManager(employee) && employee.locationId === locationId
  );

  return {
    date: today,
    employeeId: firstRepairer?.id ?? "",
    yardManagerId: firstManager?.id ?? "",
    locationId,
    shift: firstRepairer?.shift ?? "AM",
    lines: createLines(palletTypes.filter((pallet) => pallet.active)),
    phases: createPhases(),
    clockIn: "7:00 AM",
    clockOut: "3:30 PM",
    manualHours: 8.5,
    breakProfile: "standard",
    notes: "",
    supplies: []
  };
}

function migrateEntry(raw: DailyEntry | (Omit<DailyEntry, "lines"> & { lines?: ProductionLine[]; palletTypeId?: string; quantity?: number })): DailyEntry {
  const legacy = raw as Omit<DailyEntry, "lines"> & { lines?: ProductionLine[]; palletTypeId?: string; quantity?: number };
  const sourceLines = Array.isArray(legacy.lines)
    ? legacy.lines
    : legacy.palletTypeId
      ? [{ palletTypeId: legacy.palletTypeId, quantity: Number(legacy.quantity ?? 0) }]
      : [];
  const mergedLines = new Map<string, number>();
  let migratedLegacyId = false;

  for (const line of sourceLines) {
    const resolvedId = legacyPalletTypeAliases[line.palletTypeId] ?? line.palletTypeId;
    migratedLegacyId ||= resolvedId !== line.palletTypeId;
    mergedLines.set(resolvedId, (mergedLines.get(resolvedId) ?? 0) + Number(line.quantity ?? 0));
  }

  // Heal the UTC date-rollover bug on read: entries keyed after 5 PM Pacific
  // before the fix were stamped with the next day's UTC date, so they landed on
  // the wrong day (and Sunday evenings on the wrong week). Correcting the date
  // here — the one funnel every loaded entry passes through — means every total,
  // filter and export downstream groups by the day the work actually happened,
  // with no data migration required.
  const correctedDate = correctedEntryDate(legacy);

  return {
    ...legacy,
    ...(correctedDate ? { date: correctedDate, dateCorrectedFrom: legacy.date } : {}),
    lines: Array.from(mergedLines, ([palletTypeId, quantity]) => ({ palletTypeId, quantity })),
    phases: normalizePhases(legacy.phases),
    ...(migratedLegacyId ? { updatedAt: new Date().toISOString(), updatedBy: "Legacy pallet type migration" } : {})
  } as DailyEntry;
}

function sanitizeCountSheetsForStorage(countSheets: CountSheet[]) {
  return countSheets.map((sheet) => ({
    ...sheet,
    photos: sheet.photos.filter((photo) => !photo.url.startsWith("data:")).map((photo) => ({ ...photo }))
  }));
}

// Write to localStorage without ever throwing. Quota-exceeded (the cache got
// too big) would otherwise crash the app; the cloud is the source of truth, so
// dropping the cache on failure is safe.
function safeSetItem(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    try {
      window.localStorage.removeItem(key);
    } catch {
      // ignore
    }
  }
}

// The localStorage copy of entries is only an offline cache — the cloud is the
// source of truth. Phase photos are large base64 strings that quickly blow past
// the ~5 MB localStorage quota (especially with several photos per phase), which
// would make setItem throw. Drop them from the cached copy; they reload from the
// cloud. (Lines/counts are kept so totals still work offline.)
function sanitizeEntriesForStorage(entries: DailyEntry[]): DailyEntry[] {
  return entries.map((entry) => ({
    ...entry,
    phases: entry.phases?.map((phase) => ({
      amount: phase.amount,
      bypassed: phase.bypassed,
      lines: phase.lines
    }))
  }));
}

function dataUrlToFile(dataUrl: string, fileName: string) {
  const [header, base64] = dataUrl.split(",");
  const mime = header.match(/data:(.*?);base64/)?.[1] ?? "image/jpeg";
  const binary = window.atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return new File([bytes], fileName, { type: mime });
}

// iPhone photos are often HEIC/HEIF, which Chrome can't draw to a canvas or
// show in an <img>, so they'd save as broken images. Convert them to JPEG first
// (heic2any is loaded only when a HEIC actually shows up, to keep the bundle small).
async function toRenderableImage(file: File): Promise<File> {
  const isHeic = /hei[cf]/i.test(file.type) || /\.(heic|heif)$/i.test(file.name);
  if (!isHeic) return file;
  try {
    const heic2any = (await import("heic2any")).default;
    const converted = await heic2any({ blob: file, toType: "image/jpeg", quality: 0.85 });
    const blob = Array.isArray(converted) ? converted[0] : converted;
    const name = file.name.replace(/\.[^.]+$/, "") || "photo";
    return new File([blob], `${name}.jpg`, { type: "image/jpeg" });
  } catch {
    return file;
  }
}

// Parse a quantity entry that may be several numbers added together, e.g.
// "13 7 14" or "13+7+14" -> [13, 7, 14]. Used so a count sheet's stacked
// numbers can be typed and summed.
function parseQuantityParts(text: string): number[] {
  return text
    .split(/[\s+,]+/)
    .map((piece) => piece.trim())
    .filter(Boolean)
    .map(Number)
    .filter((value) => Number.isFinite(value) && value > 0);
}

// ---- Custom on-screen numeric keypad for phones/tablets ----
// The native numeric keypad has no space bar, and space is how quantities are
// added together (e.g. "13 7 14" = 34). So on touch devices we suppress the
// native keyboard and show this keypad, which has digits AND a space key.
type KeypadTarget = {
  insert: (text: string) => void;
  backspace: () => void;
  done: () => void;
};
const MobileKeypadContext = createContext<{ register: (target: KeypadTarget | null) => void }>({
  register: () => undefined
});

// True on coarse-pointer devices (phones/tablets). Computed after mount so it
// never differs between server and first client render.
function useIsTouch() {
  const [touch, setTouch] = useState(false);
  useEffect(() => {
    try {
      setTouch(window.matchMedia("(pointer: coarse)").matches);
    } catch {
      setTouch("ontouchstart" in window);
    }
  }, []);
  return touch;
}

// Keys use onMouseDown+preventDefault so tapping one never blurs (and thus never
// dismisses/commits) the field being edited; onClick does the actual work. This
// is the same trick native input toolbars use to stay open while you tap them.
function NumericKeypad({
  onKey,
  onBackspace,
  onDone
}: {
  onKey: (key: string) => void;
  onBackspace: () => void;
  onDone: () => void;
}) {
  const { t } = useT();
  const hold = (fn: () => void) => ({
    onMouseDown: (event: { preventDefault: () => void }) => event.preventDefault(),
    onClick: fn
  });
  const keyClass =
    "flex h-14 select-none items-center justify-center rounded-lg bg-white text-2xl font-black text-steel-900 shadow-sm active:bg-steel-200";
  return (
    <div
      className="fixed inset-x-0 bottom-0 z-[70] border-t border-steel-300 bg-steel-100 px-1.5 pt-1.5"
      style={{ paddingBottom: "calc(env(safe-area-inset-bottom) + 6px)" }}
    >
      <div className="mx-auto max-w-md">
        <div className="grid grid-cols-3 gap-1.5">
          {["7", "8", "9", "4", "5", "6", "1", "2", "3"].map((digit) => (
            <button key={digit} type="button" className={keyClass} {...hold(() => onKey(digit))}>
              {digit}
            </button>
          ))}
          <button type="button" className={keyClass + " col-span-2"} {...hold(() => onKey("0"))}>
            0
          </button>
          <button type="button" className={keyClass + " text-3xl"} aria-label="Backspace" {...hold(onBackspace)}>
            ⌫
          </button>
        </div>
        {/* + lives in its own colored bar, well away from the number keys, so
            tapping it can't be mistaken for the "1" above it. */}
        <button
          type="button"
          aria-label="Plus"
          className="mt-1.5 flex h-12 w-full select-none items-center justify-center gap-2 rounded-lg border-2 border-workshop-500 bg-workshop-100 text-2xl font-black text-workshop-700 active:bg-workshop-200"
          {...hold(() => onKey("+"))}
        >
          + <span className="text-sm font-black uppercase tracking-wide">{t("add")}</span>
        </button>
        <button
          type="button"
          className="mt-1.5 h-12 w-full rounded-lg bg-workshop-500 text-lg font-black text-white active:bg-workshop-700"
          {...hold(onDone)}
        >
          {t("Done")}
        </button>
      </div>
    </div>
  );
}

// Renders the keypad whenever a QuantityInput registers itself (on touch focus).
function MobileKeypadProvider({ children }: { children: ReactNode }) {
  const [target, setTarget] = useState<KeypadTarget | null>(null);
  return (
    <MobileKeypadContext.Provider value={{ register: setTarget }}>
      {children}
      {target && (
        <NumericKeypad
          onKey={(key) => target.insert(key)}
          onBackspace={() => target.backspace()}
          onDone={() => target.done()}
        />
      )}
    </MobileKeypadContext.Provider>
  );
}

// A quantity box that accepts a single number or several numbers separated by
// spaces/plus signs. While focused it shows what you type; on blur it commits
// the sum (and the list of numbers, so a breakdown can be shown).
function QuantityInput({
  value,
  parts,
  onCommit,
  className,
  mode = "total",
  multiline = false
}: {
  value: number;
  parts?: number[];
  onCommit: (sum: number, parts: number[]) => void;
  className?: string;
  // "total" shows the summed number when blurred; "parts" shows the editable
  // list of numbers (e.g. "3 3 6 2 3 5") so the breakdown can be corrected.
  mode?: "total" | "parts";
  // When true, renders a textarea that stays one line for short content and
  // wraps to more lines (growing taller) only when it can't fit — so a long
  // equation is fully visible without horizontal scrolling, especially on phones.
  multiline?: boolean;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const keypad = useContext(MobileKeypadContext);
  const isTouch = useIsTouch();
  // Show the added numbers with + signs, e.g. "6 + 4 + 2 + 7".
  const expression = parts && parts.length > 1 ? parts.join(" + ") : value === 0 ? "" : String(value);
  const blurred = mode === "parts" ? expression : value === 0 ? "" : String(value);
  const display = editing !== null ? editing : blurred;
  // Grow the textarea's height to fit its content (wrapping when needed).
  useEffect(() => {
    const el = textareaRef.current;
    if (!multiline || !el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [display, multiline]);
  function commit() {
    if (editing === null) return;
    const nums = parseQuantityParts(editing);
    onCommit(
      nums.reduce((total, n) => total + n, 0),
      nums
    );
    setEditing(null);
  }
  function fieldEl() {
    return multiline ? textareaRef.current : inputRef.current;
  }
  function handleFocus() {
    setEditing(expression);
    if (!isTouch) return;
    // On touch, drive the field with our on-screen keypad (which has a space
    // key) instead of the native keyboard.
    keypad.register({
      insert: (text) => setEditing((prev) => (prev ?? "") + text),
      backspace: () => setEditing((prev) => (prev ?? "").slice(0, -1)),
      done: () => fieldEl()?.blur()
    });
    // Keep the field visible above the keypad.
    window.setTimeout(() => fieldEl()?.scrollIntoView({ block: "center", behavior: "smooth" }), 60);
  }
  function handleBlur() {
    keypad.register(null);
    commit();
  }
  const shared = {
    className,
    // On touch, suppress the native keyboard (inputMode "none") and use the
    // custom keypad; on desktop, allow normal typing (the space bar works there).
    inputMode: (isTouch ? "none" : "text") as "none" | "text",
    placeholder: "0",
    value: display,
    onFocus: handleFocus,
    onChange: (event: { target: { value: string } }) => setEditing(event.target.value)
  };
  if (multiline) {
    return (
      <textarea
        {...shared}
        ref={textareaRef}
        rows={1}
        onBlur={handleBlur}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            (event.target as HTMLTextAreaElement).blur();
          }
        }}
      />
    );
  }
  return (
    <input
      {...shared}
      ref={inputRef}
      type="text"
      onBlur={handleBlur}
      onKeyDown={(event) => {
        if (event.key === "Enter") (event.target as HTMLInputElement).blur();
      }}
    />
  );
}

// Trigger a browser download for a URL (data: or blob:).
function triggerDownload(href: string, fileName: string) {
  const anchor = document.createElement("a");
  anchor.href = href;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}

// Reads the translateY a drag handler set on an element's inline style, so the
// next frame can be computed relative to the element's untransformed position.
function extractTranslateY(element: HTMLElement): number {
  const match = /translateY\((-?[\d.]+)px\)/.exec(element.style.transform);
  return match ? Number(match[1]) : 0;
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

// Renders the image with the given rotation baked in, returning a JPEG blob.
// Fetches to a blob first so remote (http) photos don't taint the canvas.
async function rotatedPhotoBlob(src: string, rotation: number): Promise<Blob> {
  const sourceBlob = await (await fetch(src)).blob();
  if (rotation === 0) return sourceBlob;
  const objectUrl = URL.createObjectURL(sourceBlob);
  try {
    const img = await loadImageElement(objectUrl);
    const swap = rotation === 90 || rotation === 270;
    const canvas = document.createElement("canvas");
    canvas.width = swap ? img.naturalHeight : img.naturalWidth;
    canvas.height = swap ? img.naturalWidth : img.naturalHeight;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("no canvas context");
    context.translate(canvas.width / 2, canvas.height / 2);
    context.rotate((rotation * Math.PI) / 180);
    context.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((result) => (result ? resolve(result) : reject(new Error("toBlob failed"))), "image/jpeg", 0.92)
    );
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

// Download a photo to the device, baking in any on-screen rotation so the saved
// file is oriented the way the viewer is showing it.
async function downloadPhoto(dataUrl: string, rotationDeg: number, fileName: string) {
  const rotation = (((rotationDeg % 360) + 360) % 360);
  try {
    const blob = await rotatedPhotoBlob(dataUrl, rotation);
    const url = URL.createObjectURL(blob);
    triggerDownload(url, fileName);
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  } catch {
    // Fallback: download the original data URL directly.
    triggerDownload(dataUrl, fileName);
  }
}

// Open an image in a new browser tab, oriented exactly as the viewer shows it —
// any rotation applied on screen is baked into what the tab displays. Chrome
// blocks navigating a new tab straight to a data: URL, so those become blob:
// URLs; http(s) URLs only open directly when there is no rotation to apply.
async function openImageInNewTab(src: string, rotationDeg = 0) {
  const rotation = (((rotationDeg % 360) + 360) % 360);
  try {
    if (rotation === 0 && /^https?:/i.test(src)) {
      window.open(src, "_blank", "noopener");
      return;
    }
    const blob = await rotatedPhotoBlob(src, rotation);
    const url = URL.createObjectURL(blob);
    window.open(url, "_blank", "noopener");
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch {
    window.open(src, "_blank", "noopener");
  }
}

async function compressImage(input: File) {
  if (!input.type.startsWith("image/") && !/\.(heic|heif)$/i.test(input.name)) return input;
  const file = await toRenderableImage(input);

  const imageUrl = URL.createObjectURL(file);
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = imageUrl;
    });
    const maxSide = 1600;
    const ratio = Math.min(1, maxSide / Math.max(image.width, image.height));
    const width = Math.max(1, Math.round(image.width * ratio));
    const height = Math.max(1, Math.round(image.height * ratio));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) return file;
    context.drawImage(image, 0, 0, width, height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.76));
    if (!blob) return file;
    const outputName = file.name.replace(/\.[^.]+$/, "") || "count-sheet";
    return new File([blob], `${outputName}.jpg`, { type: "image/jpeg" });
  } catch {
    return file;
  } finally {
    URL.revokeObjectURL(imageUrl);
  }
}

// Profile photos are stored inside the person's record, so a full-size phone
// photo (several MB) made the save request too big for the server and it was
// silently dropped. Shrink it to a small square-ish JPEG first (~50–150 KB).
async function profilePhotoDataUrl(input: File): Promise<string> {
  const file = await toRenderableImage(input);
  const imageUrl = URL.createObjectURL(file);
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("unreadable"));
      img.src = imageUrl;
    });
    const maxSide = 640;
    const ratio = Math.min(1, maxSide / Math.max(image.width, image.height));
    const width = Math.max(1, Math.round(image.width * ratio));
    const height = Math.max(1, Math.round(image.height * ratio));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("unreadable");
    context.drawImage(image, 0, 0, width, height);
    return canvas.toDataURL("image/jpeg", 0.85);
  } finally {
    URL.revokeObjectURL(imageUrl);
  }
}

async function migrateLegacyCountSheets(countSheets: CountSheet[]) {
  const migrated: CountSheet[] = [];

  for (const sheet of countSheets) {
    const legacyPhotos = sheet.photos.filter((photo) => photo.url.startsWith("data:"));
    if (legacyPhotos.length === 0) continue;

    const formData = new FormData();
    formData.append("date", sheet.date);
    formData.append("locationId", sheet.locationId);
    formData.append("shift", sheet.shift);
    formData.append("uploadedBy", sheet.uploadedBy || "Counter");
    formData.append("notes", sheet.notes ?? "");
    legacyPhotos.forEach((photo, index) => {
      formData.append("photos", dataUrlToFile(photo.url, photo.fileName || `legacy-count-sheet-${index + 1}.jpg`));
    });

    try {
      const response = await authedFetch("/api/count-sheets", { method: "POST", body: formData });
      const result = (await response.json()) as { countSheet?: CountSheet };
      if (result.countSheet) migrated.push(result.countSheet);
    } catch {
      // If migration fails, the sanitized metadata still prevents quota crashes.
    }
  }

  return migrated;
}

function classNames(...classes: Array<string | false | undefined>) {
  return classes.filter(Boolean).join(" ");
}

const allViews: View[] = ["entry", "count-sheets", "production-grid", "dashboard", "live-yards", "payroll", "cloud", "users", "settings"];

export default function Home() {
  const { configured, profile, signOut } = useAuth();
  const allowedViews = (configured && profile ? roleViews[profile.role] : allViews) as View[];
  const [view, setView] = useState<View>("entry");
  // Fleet tab (Samsara): shown to the logins lib/previewAccess allows, with a
  // live "● N moving" count on its menu button.
  const fleetAllowed = useSamsaraAccess(profile?.id);
  const fleetStatus = useFleetStatus(fleetAllowed);
  const fleetMoving = fleetStatus.moving;
  // Header yard alert → "Show on map": open Fleet zoomed on that yard.
  function showYardOnMap(yardId: string) {
    try {
      window.sessionStorage.setItem("mgp-fleet-zoom-yard", yardId);
    } catch {
      // storage blocked — the event below covers an open Fleet tab
    }
    setView("fleet");
    window.dispatchEvent(new CustomEvent("mgp-fleet-zoom-yard", { detail: yardId }));
  }
  const [adminTab, setAdminTab] = useState<AdminTab>("settings");
  const [darkMode, setDarkMode] = useState(false);
  // UI language. Managers default to Spanish (most read Spanish) but anyone can
  // toggle; the choice is remembered.
  const [language, setLanguage] = useState<Language>("en");
  const [entries, setEntries] = useState<DailyEntry[]>([]);
  // Always mirrors the latest entries so a background refresh can merge against
  // what's currently on screen (including saves that haven't synced yet) instead
  // of reading a stale closure. Assigned during render — safe for a ref.
  const entriesRef = useRef<DailyEntry[]>([]);
  entriesRef.current = entries;
  // Personal pallet-row order for the entry screen, one per signed-in account.
  // Loaded from this device first (instant), then from the account so the same
  // order follows the user to any device. Empty = default order.
  const [palletOrder, setPalletOrder] = useState<string[]>([]);
  const palletOrderStorageKey = `mgp-pallet-order-v1:${profile?.id ?? "local"}`;
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(palletOrderStorageKey);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) setPalletOrder(parsed.filter((id): id is string => typeof id === "string"));
      }
    } catch {
      // ignore storage access issues
    }
    if (!configured || !profile) return;
    authedFetch("/api/auth/preferences")
      .then((response) => response.json())
      .then((result: { ok?: boolean; palletOrder?: string[] | null }) => {
        if (result.ok && Array.isArray(result.palletOrder) && result.palletOrder.length > 0) {
          setPalletOrder(result.palletOrder);
        }
      })
      .catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [configured, profile?.id]);

  function handlePalletOrderChange(ids: string[]) {
    setPalletOrder(ids);
    safeSetItem(palletOrderStorageKey, JSON.stringify(ids));
    // Persist to the account so the order follows this user to other devices.
    if (configured && profile) {
      authedFetch("/api/auth/preferences", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ palletOrder: ids })
      }).catch(() => undefined);
    }
  }

  // Ids of entries deleted on this device. The background cloud pull merges in
  // any cloud record it doesn't have locally, so without this a deleted entry
  // whose DELETE hadn't landed yet would come straight back — e.g. the old
  // record left at the wrong yard after a day was moved. Pulls skip these ids
  // and re-fire the DELETE if the cloud still has them.
  const deletedEntryIdsRef = useRef<Set<string>>(new Set());
  const [countSheets, setCountSheets] = useState<CountSheet[]>([]);
  const [palletTypes, setPalletTypes] = useState<PalletType[]>(defaultPalletTypes);
  // Fixed list for now. Kept in state so an admin screen can manage it later
  // without the entry form changing.
  const [supplyTypes] = useState<SupplyType[]>(defaultSupplyTypes);
  // Supply money is admin-only. Managers can open the Production Grid and run
  // its exports, so every report has to ask this too — not just the on-screen
  // grid.
  const canSeeSupplyCost = !configured || profile?.role === "admin";
  // Supply prices that change over time (lib/supplyPrices): loaded for admins,
  // reloaded after an edit; the counter redraws every supply cost.
  const [, setSupplyPricesVersion] = useState(0);
  useEffect(() => {
    const redraw = () => setSupplyPricesVersion((value) => value + 1);
    window.addEventListener(SUPPLY_PRICES_EVENT, redraw);
    if (configured && profile?.role === "admin") void loadSupplyPrices();
    return () => window.removeEventListener(SUPPLY_PRICES_EVENT, redraw);
  }, [configured, profile?.role]);
  const [employeeList, setEmployeeList] = useState<Employee[]>(defaultEmployees);
  const [employeeAliases, setEmployeeAliases] = useState<Map<string, string>>(new Map());
  // Names an admin has deleted. Held in a ref because the roster reconcile
  // below reads it during an effect that must see the value from the same
  // render the roster arrived in, not one render later.
  const deletedNames = useRef<Set<string>>(new Set<string>());
  // Sets the roster with same-name duplicates collapsed to one person, and
  // re-points any production saved against a dropped duplicate at the record
  // that was kept, so a repairer's numbers stay whole instead of splitting
  // across two copies of them. Nothing is deleted from the cloud here — the
  // duplicate row simply stops being shown.
  //
  // Deleted repairers arrive as tombstones (deletedByAdmin). They are kept out
  // of the roster but remembered, so the reconcile can tell "never added" from
  // "deliberately removed" and stops re-seeding them.
  function applyRoster(list: Employee[]) {
    for (const employee of list) {
      if (employee.deletedByAdmin) deletedNames.current.add(rosterNameKey(employee.name));
    }
    const { employees, aliasById } = dedupeEmployees(list.filter((employee) => !employee.deletedByAdmin));
    setEmployeeList(employees);
    setEmployeeAliases(aliasById);
  }
  // Entries can arrive before or after the roster, so re-point them whenever
  // either changes. Returning the same array when nothing matched keeps this
  // from re-rendering in a loop.
  useEffect(() => {
    if (employeeAliases.size === 0) return;
    setEntries((current) => {
      let changed = false;
      const next = current.map((entry) => {
        const kept = employeeAliases.get(entry.employeeId);
        if (!kept) return entry;
        changed = true;
        return { ...entry, employeeId: kept };
      });
      return changed ? next : current;
    });
  }, [employeeAliases, entries]);
  const [locationList, setLocationList] = useState<Location[]>(defaultLocations);
  const [shiftList, setShiftList] = useState<Shift[]>(defaultShifts);
  const [settings, setSettings] = useState<PayrollSettings>(payrollSettings);
  const [form, setForm] = useState<EntryForm>(() => createBlankForm(defaultPalletTypes, defaultEmployees));
  // Id of the saved entry the form is currently editing (so Save updates it
  // instead of creating a duplicate). Null when starting a brand-new entry.
  const [editingEntryId, setEditingEntryId] = useState<string | null>(null);
  const [saveStatus, setSaveStatus] = useState("Ready");
  const [adminStatus, setAdminStatus] = useState("Spreadsheet-style setup is ready.");
  const [selectedWeek, setSelectedWeek] = useState(getWeekKey(today));
  const [editingEntry, setEditingEntry] = useState<DailyEntry | null>(null);
  const [viewingEntry, setViewingEntry] = useState<DailyEntry | null>(null);
  const [profileEmployeeId, setProfileEmployeeId] = useState<string | null>(null);
  const [entriesLoaded, setEntriesLoaded] = useState(false);
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const [rosterLoaded, setRosterLoaded] = useState(false);
  // Set only once the roster endpoint actually answered. rosterLoaded flips even
  // when that request fails, and the two seeding effects below re-create anyone
  // missing from the built-in list — so running them on a failed load would
  // resurrect every deleted repairer and push them back to the shared roster.
  const [rosterFromCloud, setRosterFromCloud] = useState(false);
  const [toast, setToast] = useState("");
  const [changeLog, setChangeLog] = useState<ChangeLogEntry[]>([]);
  const toastTimer = useRef<number | undefined>(undefined);
  // Tracks whether the entry form has unsaved local edits. When it doesn't, the
  // view is safe to auto-refresh from incoming cloud data (so a manager/admin
  // who is just watching sees others' new photos/counts appear live); when it
  // does, we leave the form alone so we never clobber what someone is typing.
  const formDirtyRef = useRef(false);
  // Latest form selection, read inside the auto-refresh effect without making
  // it depend on (and re-run for) every keystroke.
  const formSelectionRef = useRef({ employeeId: "", date: "", locationId: "" });
  formSelectionRef.current = { employeeId: form.employeeId, date: form.date, locationId: form.locationId };

  function showToast(message: string) {
    setToast(message);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(""), 2600);
  }

  // Keep the active tab valid for the signed-in role. Fleet isn't a role
  // view — it's open to whoever the Samsara access check allows.
  useEffect(() => {
    if (view === "fleet" ? !fleetAllowed : !allowedViews.includes(view)) {
      setView(allowedViews[0]);
    }
  }, [allowedViews, view, fleetAllowed]);

  // One-time correction of the yard managers to the real people, applied once
  // per browser after the roster loads and saved to the cloud for everyone.
  useEffect(() => {
    if (!rosterLoaded || !rosterFromCloud) return;
    if (window.localStorage.getItem("mgp-manager-fix-v1")) return;
    window.localStorage.setItem("mgp-manager-fix-v1", "1");

    for (const name of ["Lupita Reyes", "Marco", "Axel"]) {
      const placeholder = employeeList.find((employee) => employee.name === name && employee.role === "supervisor");
      if (placeholder) updateEmployee(placeholder.id, { role: "employee" });
    }

    const correctManagers = [
      { name: "Adrian Baeza", locationId: "fontana" },
      { name: "Ernesto Fernandez", locationId: "citrus" },
      { name: "Luis Soriano", locationId: "mesa" }
    ];
    for (const manager of correctManagers) {
      const existing = employeeList.find((employee) => employee.name === manager.name);
      if (existing) {
        if (existing.role !== "supervisor") updateEmployee(existing.id, { role: "supervisor" });
      } else {
        // An admin who deleted this person meant it — don't re-create them.
        if (deletedNames.current.has(rosterNameKey(manager.name))) continue;
        createEmployee({ name: manager.name, locationId: manager.locationId, shift: "AM", active: true, role: "supervisor", notes: "", photoDataUrl: "" });
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rosterLoaded, rosterFromCloud]);

  // One-time rebuild of the full roster to match the official per-yard list
  // (from the managers' PDF). Matches existing people by name to keep their
  // photos/ids, moves the ones on the list to the right yard/role, and adds
  // anyone missing. It never deactivates anyone — repairers stay Active unless
  // an admin manually toggles them off. Saved to the cloud for everyone.
  useEffect(() => {
    if (!rosterLoaded || !rosterFromCloud) return;
    // Bump this key whenever the official per-yard roster (lib/data.ts) changes
    // so every device re-applies it once and overwrites stale saved assignments.
    if (window.localStorage.getItem("mgp-roster-pdf-v5")) return;
    window.localStorage.setItem("mgp-roster-pdf-v5", "1");

    const norm = rosterNameKey;
    const targetByName = new Map(defaultEmployees.map((employee) => [norm(employee.name), employee]));
    const matched = new Set<string>();

    const reconciled: Employee[] = employeeList.map((employee) => {
      // Respect the stored Active state; the manual flag only ever forces a
      // person OFF. The old rule (`active = !deactivatedByAdmin`) turned
      // everyone back on whenever a record was missing the flag — which is
      // exactly what a summary-built or stale copy looks like — so every new
      // device resurrected people an admin had turned off.
      const active = employee.deactivatedByAdmin ? false : employee.active;
      const target = targetByName.get(norm(employee.name));
      if (target) {
        matched.add(norm(employee.name));
        // An admin who moved someone's yard or changed their role meant it.
        // The built-in list is a starting point, not an authority over a
        // deliberate change.
        const edited = new Set(employee.adminEdited ?? []);
        return {
          ...employee,
          locationId: edited.has("locationId") ? employee.locationId : target.locationId,
          role: edited.has("role") ? employee.role : target.role,
          active
        };
      }
      return { ...employee, active };
    });

    const existingIds = new Set(employeeList.map((employee) => employee.id));
    for (const target of defaultEmployees) {
      if (matched.has(norm(target.name))) continue;
      // Matching on name alone missed the rename case: give someone their
      // surname and the built-in name no longer matches, so a second copy was
      // pushed carrying the SAME id, the old first-name-only name and no
      // photo. preferredEmployee scores built-in ids +4, so that copy won and
      // the rename and picture were written back over in the cloud.
      if (existingIds.has(target.id)) continue;
      // Deleting a repairer used to be undone by this line: the built-in list
      // still had them, so the next device to run this re-added them and saved
      // it back to the cloud, and they reappeared for everyone. A deletion is a
      // deliberate admin choice, so it wins over the built-in roster.
      if (deletedNames.current.has(norm(target.name))) continue;
      // Keep the built-in id. Minting a fresh "mgp-…" id here is what created a
      // second record for people the roster already had (their seed photo is
      // keyed to the original id), so reuse it and let the dedupe collapse any
      // same-name record that already exists.
      reconciled.push({ ...target });
    }

    const changed = reconciled.filter((employee, index) => {
      const before = employeeList[index];
      return !before || before.id !== employee.id || before.locationId !== employee.locationId || before.role !== employee.role || before.active !== employee.active;
    });

    applyRoster(reconciled);
    changed.forEach(saveEmployeeToCloud);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rosterLoaded, rosterFromCloud]);

  // These loads hit endpoints that now require a session, and the session token
  // is only available once Supabase has restored it. Running on mount alone
  // meant the first fetch went out unauthenticated, came back 401, and left the
  // app on whatever localStorage held — which is how zeroed pallet rates
  // survived. Wait for auth to settle, then load.
  useEffect(() => {
    if (configured && !profile) return;
    const savedEntries = window.localStorage.getItem(entryStorageKey) ?? window.localStorage.getItem("mgp-daily-entries");
    let localEntries: DailyEntry[] = [];
    if (savedEntries) {
      localEntries = (JSON.parse(savedEntries) as DailyEntry[]).map(migrateEntry);
      safeSetItem(entryStorageKey, JSON.stringify(sanitizeEntriesForStorage(localEntries)));
      setEntries(localEntries);
    }

    // Load the cloud first, then merge with cloud winning. The local copy is a
    // cache that has been stripped of photos (to fit the storage quota), so it
    // must NEVER overwrite a cloud entry — doing so erased photos. Only push up
    // local entries the cloud doesn't have yet (e.g. created while offline).
    authedFetch("/api/entries")
      .then((response) => response.json())
      .then((result: { entries: DailyEntry[] }) => {
        const cloudEntries = result.entries.map(migrateEntry);
        // Tombstones count as "the cloud has this id" (so the cached copy is
        // never pushed back up), but they are dropped from what's shown.
        const cloudIds = new Set(cloudEntries.map((entry) => entry.id));
        const merged = new Map<string, DailyEntry>();
        // Local first, cloud second, so the cloud's photo-bearing copy wins.
        [...localEntries, ...cloudEntries].forEach((entry) => merged.set(entry.id, entry));
        setEntries(
          Array.from(merged.values())
            .filter((entry) => !entry.deleted)
            .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt))
        );
        localEntries
          .filter((entry) => !cloudIds.has(entry.id))
          .forEach((entry) => {
            authedFetch("/api/entries?syncSheets=false", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(entry)
            }).catch(() => undefined);
          });
      })
      .finally(() => setEntriesLoaded(true));

    const savedCountSheets = window.localStorage.getItem(countSheetStorageKey);
    if (savedCountSheets) {
      const parsedCountSheets = JSON.parse(savedCountSheets) as CountSheet[];
      setCountSheets(sanitizeCountSheetsForStorage(parsedCountSheets));
      migrateLegacyCountSheets(parsedCountSheets).then((migrated) => {
        if (migrated.length > 0) {
          setCountSheets((current) => [...migrated, ...current.filter((sheet) => !sheet.photos.some((photo) => photo.url.startsWith("data:")))]);
        }
      });
    }

    const savedPallets = window.localStorage.getItem(palletStorageKey);
    if (savedPallets) {
      const cached = JSON.parse(savedPallets) as PalletType[];
      // A cache where every rate is 0 can only have come from a response that
      // withheld them, and it would silently price a whole week at $0.00.
      // Discard it and fall back to the built-in rates until the server answers.
      const ratesMissing = cached.length > 0 && cached.every((pallet) => !Number(pallet.rate));
      if (ratesMissing) {
        setPalletTypes(defaultPalletTypes);
        safeSetItem(palletStorageKey, JSON.stringify(defaultPalletTypes));
      } else {
        setPalletTypes(cached);
      }
    } else {
      safeSetItem(palletStorageKey, JSON.stringify(defaultPalletTypes));
    }

    const savedLocations = window.localStorage.getItem(locationStorageKey);
    const effectiveLocations: Location[] = savedLocations ? JSON.parse(savedLocations) : defaultLocations;
    if (savedLocations) {
      setLocationList(effectiveLocations);
    }

    const savedEmployees = window.localStorage.getItem(employeeStorageKey);
    const localRoster = ensureYardManagers(
      savedEmployees ? (JSON.parse(savedEmployees) as Employee[]) : defaultEmployees,
      effectiveLocations
    );
    applyRoster(withSeedPhotos(localRoster));

    // Pull the shared roster from the cloud; if the cloud is empty, seed it from
    // this device so existing repairers move up.
    authedFetch("/api/employees")
      .then((response) => response.json())
      .then(async (result: { employees: Employee[]; storage?: string }) => {
        // Only a real answer counts. A denied or malformed response carries no
        // `storage`, and treating that as "roster known" is what would let the
        // reconcile below re-seed deleted repairers from the built-in list.
        if (result.storage === "local") {
          setRosterFromCloud(true);
          return;
        }
        if (result.storage !== "cloud") return;
        if (result.employees.length > 0) {
          applyRoster(withSeedPhotos(ensureYardManagers(result.employees, effectiveLocations)));
        } else {
          await Promise.all(
            localRoster.map((employee) =>
              authedFetch("/api/employees", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(employee)
              }).catch(() => undefined)
            )
          );
        }
        setRosterFromCloud(true);
      })
      .catch(() => undefined)
      .finally(() => setRosterLoaded(true));

    authedFetch("/api/change-log")
      .then((response) => response.json())
      .then((result: { entries: ChangeLogEntry[] }) => setChangeLog(result.entries ?? []))
      .catch(() => undefined);

    const savedShifts = window.localStorage.getItem(shiftStorageKey);
    if (savedShifts) {
      setShiftList(JSON.parse(savedShifts));
    }

    const savedPayrollSettings = window.localStorage.getItem(payrollSettingsStorageKey);
    if (savedPayrollSettings) {
      const parsedSettings = { ...payrollSettings, ...JSON.parse(savedPayrollSettings) } as PayrollSettings;
      setSettings({
        ...parsedSettings,
        minimumWage: parsedSettings.minimumWage === 16.5 ? payrollSettings.minimumWage : parsedSettings.minimumWage
      });
    }

    authedFetch("/api/settings")
      .then((response) => response.json())
      .then((result: { settings: PayrollSettings }) => setSettings({ ...payrollSettings, ...result.settings }))
      .finally(() => setSettingsLoaded(true));

    authedFetch("/api/pallet-types")
      .then((response) => response.json())
      .then((result: { configured: boolean; storage?: string; palletTypes: PalletType[] }) => {
        if (result.palletTypes.length > 0) {
          setPalletTypes(result.palletTypes);
          setAdminStatus(result.configured ? "Loaded pallet types from Supabase." : "Loaded pallet types from local server storage.");
        }
      })
      .catch(() => setAdminStatus("Using local storage until Supabase is configured."));

    authedFetch("/api/count-sheets")
      .then((response) => response.json())
      .then((result: { configured: boolean; storage?: "local"; countSheets: CountSheet[] }) => {
        if (result.configured || result.storage === "local") {
          setCountSheets(result.countSheets);
        }
      })
      .catch(() => undefined);
  }, [configured, profile]);

  useEffect(() => {
    if (!entriesLoaded) return;
    const loadSharedEntries = () => {
      authedFetch("/api/entries", { cache: "no-store" })
        .then((response) => response.json())
        .then((result: { entries: DailyEntry[] }) => {
          // Merge the cloud pull with what's already on screen instead of
          // replacing it outright. A background refresh (10s poll, 180s timer,
          // or window focus) must NEVER erase an entry the user just saved but
          // that hasn't finished syncing to the cloud yet — that was the "I
          // entered it but it disappeared / didn't show" bug. Rules: keep the
          // newer copy per id (a fresh local edit beats a stale cloud row),
          // keep any local-only entry the cloud doesn't have yet, and re-push
          // those local-only ones so a failed save still reaches the cloud.
          // Entries deleted here stay deleted: skip them, and nudge the cloud
          // again if it still holds a LIVE copy (a tombstoned one is done —
          // re-deleting it would bump updated_at and ping every client forever).
          result.entries
            .filter((entry) => deletedEntryIdsRef.current.has(entry.id) && !entry.deleted)
            .forEach((entry) => {
              authedFetch(`/api/entries/${entry.id}`, { method: "DELETE" }).catch(() => undefined);
            });
          const cloudEntries = result.entries.map(migrateEntry).filter((entry) => !deletedEntryIdsRef.current.has(entry.id));
          const cloudById = new Map(cloudEntries.map((entry) => [entry.id, entry]));
          const recency = (entry: DailyEntry) => entry.updatedAt ?? entry.createdAt ?? "";
          const merged = new Map(cloudById);
          const localOnly: DailyEntry[] = [];
          for (const local of entriesRef.current) {
            const cloud = cloudById.get(local.id);
            if (!cloud) {
              merged.set(local.id, local);
              localOnly.push(local);
            } else if (recency(local) > recency(cloud)) {
              merged.set(local.id, local);
            }
          }
          setEntries(
            Array.from(merged.values())
              .filter((entry) => !entry.deleted)
              .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt))
          );
          localOnly.forEach((entry) => {
            authedFetch("/api/entries?syncSheets=false", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(entry)
            }).catch(() => undefined);
          });
        })
        .catch(() => undefined);
    };
    // Poll a tiny fingerprint every 10s and only pull the full (photo-heavy)
    // entries when something actually changed. This makes another manager's or
    // admin's saved photos show up here within ~10s without re-downloading every
    // photo on a timer. A slow full refresh + focus refresh are safety nets.
    let lastFingerprint: string | null = null;
    const checkForChanges = async () => {
      try {
        const response = await authedFetch("/api/entries/ping", { cache: "no-store" });
        const { fingerprint } = (await response.json()) as { fingerprint?: string };
        const next = fingerprint ?? "";
        if (lastFingerprint === null) {
          lastFingerprint = next; // seed on first check; initial load already ran
          return;
        }
        if (next !== lastFingerprint) {
          lastFingerprint = next;
          loadSharedEntries();
        }
      } catch {
        // ignore transient network errors
      }
    };
    // Pallet types were only fetched once, at page load, so a pallet added on one
    // device stayed invisible to everyone else until they reloaded — including
    // the person entering production, who then couldn't record it. The list is
    // small, so re-reading it on a slow timer (and whenever the tab regains
    // focus) is cheap and keeps every screen offering the same pallets.
    const refreshPalletTypes = async () => {
      try {
        const response = await authedFetch("/api/pallet-types", { cache: "no-store" });
        if (!response.ok) return;
        const result = (await response.json()) as { palletTypes?: PalletType[] };
        if (!result.palletTypes || result.palletTypes.length === 0) return;
        setPalletTypes((current) => {
          const changed =
            current.length !== result.palletTypes!.length ||
            result.palletTypes!.some((pallet) => {
              const existing = current.find((item) => item.id === pallet.id);
              return !existing || existing.rate !== pallet.rate || existing.code !== pallet.code || existing.description !== pallet.description || existing.active !== pallet.active;
            });
          return changed ? result.palletTypes! : current;
        });
      } catch {
        // ignore transient network errors
      }
    };
    // The roster has the same problem: a repairer added or renamed in Admin was
    // invisible elsewhere until a reload. Read the photo-free summary so this
    // stays cheap, and merge it into the records already on screen — the
    // summary carries no photos, so taking it wholesale would blank every
    // avatar. New people are added, departed ones drop out.
    const refreshRoster = async () => {
      try {
        const response = await authedFetch("/api/employees?summary=1", { cache: "no-store" });
        if (!response.ok) return;
        const result = (await response.json()) as { employees?: Employee[] };
        const all = result.employees ?? [];
        if (all.length === 0) return;
        // Tombstones ride along in the payload so this poll learns about a
        // deletion made on another device; they're remembered, then dropped.
        for (const employee of all) {
          if (employee.deletedByAdmin) deletedNames.current.add(rosterNameKey(employee.name));
        }
        const incoming = all.filter((employee) => !employee.deletedByAdmin);
        setEmployeeList((current) => {
          const byId = new Map(current.map((employee) => [employee.id, employee]));
          const merged = incoming.map((employee) => {
            const existing = byId.get(employee.id);
            return existing ? { ...existing, ...employee, photoDataUrl: existing.photoDataUrl } : employee;
          });
          const changed =
            merged.length !== current.length ||
            merged.some((employee, index) => {
              const before = current[index];
              return (
                !before ||
                before.id !== employee.id ||
                before.name !== employee.name ||
                before.locationId !== employee.locationId ||
                before.active !== employee.active ||
                before.role !== employee.role
              );
            });
          if (!changed) return current;
          const { employees: deduped } = dedupeEmployees(withSeedPhotos(merged));
          return deduped;
        });
      } catch {
        // ignore transient network errors
      }
    };
    const refreshSettings = async () => {
      try {
        const response = await authedFetch("/api/settings", { cache: "no-store" });
        if (!response.ok) return;
        const result = (await response.json()) as { settings?: PayrollSettings };
        if (result.settings) setSettings((current) => ({ ...current, ...result.settings }));
      } catch {
        // ignore transient network errors
      }
    };
    const refreshShared = () => {
      refreshPalletTypes();
      refreshRoster();
      refreshSettings();
    };
    const onFocus = () => {
      loadSharedEntries();
      refreshShared();
    };
    // Background tabs stop polling entirely — a dozen forgotten tabs across
    // the yards were generating tens of thousands of requests per day, enough
    // for Vercel's edge to mistake the traffic for an attack and 403 everyone.
    // The moment a tab becomes visible again it catches up with one refresh.
    const whenVisible = (task: () => void) => () => {
      if (!document.hidden) task();
    };
    const onVisible = () => {
      if (!document.hidden) {
        loadSharedEntries();
        refreshShared();
      }
    };
    const pingTimer = window.setInterval(whenVisible(checkForChanges), 10_000);
    const fullTimer = window.setInterval(whenVisible(loadSharedEntries), 180_000);
    const palletTimer = window.setInterval(whenVisible(refreshShared), 30_000);
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(pingTimer);
      window.clearInterval(fullTimer);
      window.clearInterval(palletTimer);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [entriesLoaded]);

  useEffect(() => {
    if (!entriesLoaded) return;
    try {
      window.localStorage.setItem(entryStorageKey, JSON.stringify(sanitizeEntriesForStorage(entries)));
    } catch {
      // Over quota or storage blocked — the cloud is the source of truth, so
      // just drop the stale cache rather than letting the write throw.
      try {
        window.localStorage.removeItem(entryStorageKey);
      } catch {
        // ignore
      }
    }
  }, [entries, entriesLoaded]);

  useEffect(() => {
    try {
      window.localStorage.setItem(countSheetStorageKey, JSON.stringify(sanitizeCountSheetsForStorage(countSheets)));
    } catch {
      window.localStorage.removeItem(countSheetStorageKey);
    }
  }, [countSheets]);

  useEffect(() => {
    safeSetItem(palletStorageKey, JSON.stringify(palletTypes));
  }, [palletTypes]);

  useEffect(() => {
    safeSetItem(employeeStorageKey, JSON.stringify(employeeList));
  }, [employeeList]);

  useEffect(() => {
    safeSetItem(locationStorageKey, JSON.stringify(locationList));
  }, [locationList]);

  useEffect(() => {
    safeSetItem(shiftStorageKey, JSON.stringify(shiftList));
  }, [shiftList]);

  useEffect(() => {
    safeSetItem(payrollSettingsStorageKey, JSON.stringify(settings));
    if (settingsLoaded) {
      authedFetch("/api/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(settings)
      }).catch(() => undefined);
    }
  }, [settings, settingsLoaded]);

  const activePalletTypes = useMemo(() => palletTypes.filter((pallet) => pallet.active), [palletTypes]);
  const activeEmployees = useMemo(() => employeeList.filter((employee) => employee.active), [employeeList]);
  const selectedEmployee = employeeList.find((employee) => employee.id === form.employeeId) ?? activeEmployees[0] ?? employeeList[0];
  const currentCalculation = calculateEntry({ ...form, id: "preview", createdAt: new Date().toISOString() }, palletTypes, settings);

  // A Manager only ever sees the yards an admin allowed them. Admins, and
  // Managers with no yards specified, see everything (empty list = all yards).
  const allowedYards = useMemo(
    () => (configured && profile?.role === "supervisor" ? profile.allowedYards : []),
    [configured, profile]
  );
  const scopedLocationList = useMemo(
    () => (allowedYards.length ? locationList.filter((location) => allowedYards.includes(location.id)) : locationList),
    [allowedYards, locationList]
  );
  const scopedEntries = useMemo(
    () => (allowedYards.length ? entries.filter((entry) => allowedYards.includes(entry.locationId)) : entries),
    [allowedYards, entries]
  );
  const scopedCountSheets = useMemo(
    () => (allowedYards.length ? countSheets.filter((sheet) => allowedYards.includes(sheet.locationId)) : countSheets),
    [allowedYards, countSheets]
  );

  // Keep a Manager's entry form on one of their allowed yards.
  useEffect(() => {
    if (allowedYards.length && !allowedYards.includes(form.locationId)) {
      handleYardChange(allowedYards[0]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allowedYards]);

  // Keep the selected repairer valid. Roster reconciliation can change employee
  // ids (e.g. "jose-ramirez" -> "mgp-jose-ramirez"), leaving form.employeeId
  // pointing at nothing — which made the card, the Repairer dropdown, and the
  // station edits disagree. Snap to this yard's first repairer only when the
  // selected id isn't a real repairer at all: someone covering another yard for
  // the day is deliberately picked from outside this yard's crew, and snapping
  // them back would make that impossible to record.
  useEffect(() => {
    if (!rosterLoaded) return;
    const repairers = activeEmployees.filter((employee) => employee.locationId === form.locationId && !isManager(employee));
    const stillValid = activeEmployees.some((employee) => employee.id === form.employeeId && !isManager(employee));
    if (!stillValid && repairers.length > 0) {
      handleEmployeeChange(repairers[0].id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeEmployees, form.locationId, rosterLoaded]);

  useEffect(() => {
    setForm((current) => {
      const currentLines = new Map(current.lines.map((line) => [line.palletTypeId, line.quantity]));
      const nextLines = activePalletTypes.map((pallet) => ({
        palletTypeId: pallet.id,
        quantity: currentLines.get(pallet.id) ?? 0
      }));

      return { ...current, lines: nextLines };
    });
  }, [activePalletTypes]);

  // Clean up saved entries so the grid and live board show the truth:
  //  1) Merge duplicate entries for the same repairer + day (the old save bug
  //     created a new record every time, which double-counted on the board and
  //     made the grid load just one of them — often an empty one showing 0).
  //  2) Snap each entry onto the repairer's current id, so renaming or
  //     re-creating a roster record doesn't orphan their production.
  // The entry's own yard is left alone: it records where that day's work
  // happened, which is not always the yard on the repairer's roster record.
  // Sums pallets, merges phase check-ins, keeps the newest record's id, deletes
  // the extras, and saves the result. Idempotent: once everything is one entry
  // per repairer/day on the right yard, there's nothing left to do.
  useEffect(() => {
    if (!entriesLoaded) return;
    // Canonical id + yard for each repairer name, taken from the live roster so
    // entries snap onto whatever id the dropdown currently uses (active records
    // win over deactivated duplicates).
    const idByName = new Map<string, string>();
    [...employeeList].sort((a, b) => Number(b.active) - Number(a.active)).forEach((employee) => {
      const key = normName(employee.name);
      if (!idByName.has(key)) idByName.set(key, employee.id);
    });

    const groups = new Map<string, DailyEntry[]>();
    entries.forEach((entry) => {
      // Keyed by yard too, so a repairer who covers a second yard on the same
      // day keeps two entries instead of having them merged into one.
      const key = `${normName(nameOfEmployeeId(entry.employeeId))}|${entry.date}|${entry.locationId}`;
      const group = groups.get(key);
      if (group) group.push(entry);
      else groups.set(key, [entry]);
    });

    const merged: DailyEntry[] = [];
    const deleteIds: string[] = [];
    groups.forEach((group, key) => {
      const nameKey = key.split("|")[0];
      const primary = [...group].sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""))[0];
      const targetId = idByName.get(nameKey) ?? primary.employeeId;
      const phases = combinePhases(group, palletTypes);
      const result: DailyEntry = {
        ...primary,
        employeeId: targetId,
        lines: aggregatePhaseLines(phases),
        phases
      };
      const changed = group.length > 1 || primary.employeeId !== targetId;
      if (changed) {
        merged.push(result);
        group.filter((entry) => entry.id !== primary.id).forEach((entry) => deleteIds.push(entry.id));
      }
    });

    if (merged.length === 0 && deleteIds.length === 0) return;
    const deleteSet = new Set(deleteIds);
    const mergedById = new Map(merged.map((entry) => [entry.id, entry]));
    setEntries((current) => current.filter((entry) => !deleteSet.has(entry.id)).map((entry) => mergedById.get(entry.id) ?? entry));
    merged.forEach((entry) => {
      authedFetch("/api/entries", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(entry)
      }).catch(() => undefined);
    });
    deleteIds.forEach((id) => {
      deletedEntryIdsRef.current.add(id);
      authedFetch(`/api/entries/${id}`, { method: "DELETE" }).catch(() => undefined);
    });
  }, [entriesLoaded, employeeList, entries]);

  // Once saved entries are loaded, hydrate the initially-selected repairer's form
  // so the grid opens showing their real numbers (matching the live board)
  // rather than a blank form.
  useEffect(() => {
    if (!entriesLoaded) return;
    const data = entryFormData(form.employeeId, form.date, form.locationId);
    setEditingEntryId(data.existingId);
    setForm((current) => ({ ...current, ...dayFields(data) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entriesLoaded]);

  // When fresh entries arrive (e.g. another manager/admin just saved photos),
  // refresh the on-screen form for the person being viewed — but only if there
  // are no unsaved local edits, so we never overwrite what someone is typing.
  // This is what makes a colleague's photos appear here live without clicking.
  useEffect(() => {
    if (!entriesLoaded || formDirtyRef.current) return;
    const { employeeId, date, locationId } = formSelectionRef.current;
    if (!employeeId) return;
    const data = entryFormData(employeeId, date, locationId);
    setEditingEntryId(data.existingId);
    setForm((current) => ({ ...current, ...dayFields(data) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entries, entriesLoaded]);


  function updateForm<T extends keyof EntryForm>(key: T, value: EntryForm[T]) {
    formDirtyRef.current = true;
    setForm((current) => ({ ...current, [key]: value }));
  }

  // Pick the starting language. Order of preference: the choice saved to the
  // account (follows the user across devices), then a device-local choice, then
  // the role default — managers start in Spanish, admins/everyone else English.
  useEffect(() => {
    if (profile?.preferredLanguage === "en" || profile?.preferredLanguage === "es") {
      setLanguage(profile.preferredLanguage);
      return;
    }
    const stored = window.localStorage.getItem("mgp-language");
    if (stored === "en" || stored === "es") {
      setLanguage(stored);
    } else if (configured && profile?.role === "supervisor") {
      setLanguage("es");
    } else {
      setLanguage("en");
    }
  }, [configured, profile?.role, profile?.preferredLanguage]);

  function changeLanguage(next: Language) {
    setLanguage(next);
    safeSetItem("mgp-language", next);
    // Persist to the account so the choice follows the user to any device.
    try {
      const token = getAccessToken();
      if (token) {
        void fetch("/api/auth/language", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify({ language: next })
        }).catch(() => undefined);
      }
    } catch {
      // Network/token issue — the device-local choice above still applies.
    }
  }

  const t = (text: string, vars?: Record<string, string | number>) => translate(language, text, vars);

  // Human name for an employee id, tolerant of id changes: checks the live
  // roster, then the built-in roster, then falls back to de-slugging the id.
  function nameOfEmployeeId(id: string): string {
    return (
      employeeList.find((employee) => employee.id === id)?.name ??
      defaultEmployees.find((employee) => employee.id === id)?.name ??
      slugToName(id)
    );
  }

  // Pulls a repairer's already-saved entry (for the given day + yard) back into
  // the form so the grid shows their real numbers instead of a blank form, and
  // remembers its id so Save updates that entry rather than creating a duplicate.
  function entryFormData(employeeId: string, date: string, locationId: string) {
    // Sum ALL of this repairer's entries for the day (across yards) so the grid
    // shows their true total even if the old save bug left duplicates or their
    // entries are split across yards. Match by NAME, not raw id, so entries
    // saved under an older id (e.g. "maria-reyes") still load for the current
    // dropdown id (e.g. "mgp-maria-reyes"). Saving consolidates into one record.
    const targetName = normName(nameOfEmployeeId(employeeId));
    const matching = entries.filter(
      (entry) => normName(nameOfEmployeeId(entry.employeeId)) === targetName && entry.date === date
    );
    const phases = combinePhases(matching, palletTypes);
    const primary =
      matching.find((entry) => entry.locationId === locationId) ??
      [...matching].sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""))[0];
    return {
      existingId: primary?.id ?? null,
      lines: aggregatePhaseLines(phases),
      phases,
      supplies: sumSupplyLines(matching)
    };
  }

  // Every field entryFormData owns. Spread this instead of naming fields at
  // each call site: `supplies` was added later and two of the five sites were
  // missed, which left the previous repairer's counts sitting in the form and
  // saved them against whoever was selected next.
  function dayFields(data: ReturnType<typeof entryFormData>) {
    return { lines: data.lines, phases: data.phases, supplies: data.supplies };
  }

  function handleEmployeeChange(employeeId: string) {
    const employee = employeeList.find((item) => item.id === employeeId);
    const data = entryFormData(employeeId, form.date, form.locationId);
    formDirtyRef.current = false;
    setEditingEntryId(data.existingId);
    setForm((current) => ({
      ...current,
      employeeId,
      shift: employee?.shift ?? current.shift,
      ...dayFields(data)
    }));
  }

  function handleDateChange(date: string) {
    const data = entryFormData(form.employeeId, date, form.locationId);
    formDirtyRef.current = false;
    setEditingEntryId(data.existingId);
    setForm((current) => ({ ...current, date, ...dayFields(data) }));
  }

  function handleYardChange(locationId: string) {
    const repairers = activeEmployees.filter((employee) => employee.locationId === locationId && !isManager(employee));
    const managers = activeEmployees.filter((employee) => employee.locationId === locationId && isManager(employee));
    // Keep the person being edited selected across a yard switch. Changing the
    // yard with someone's day loaded is how that day gets moved to the yard
    // actually worked — if the form silently flipped to the new yard's first
    // repairer, Save would write the wrong person's entry and the loaded one
    // would stay on the old yard. They remain pickable via "Other yards".
    const current = activeEmployees.find((employee) => employee.id === form.employeeId && !isManager(employee));
    const employeeId = current?.id ?? repairers[0]?.id ?? "";
    const yardManagerId = managers.some((employee) => employee.id === form.yardManagerId)
      ? form.yardManagerId
      : managers[0]?.id ?? "";
    const selectedRepairer = current ?? repairers.find((employee) => employee.id === employeeId);
    const data = entryFormData(employeeId, form.date, locationId);
    formDirtyRef.current = false;
    setEditingEntryId(data.existingId);
    setForm((current) => ({
      ...current,
      locationId,
      employeeId,
      yardManagerId,
      shift: selectedRepairer?.shift ?? current.shift,
      ...dayFields(data)
    }));
  }

  // Quantities are entered per phase. Updating a phase's line also refreshes
  // that phase's non-QC count (`amount`) and the day's aggregate `lines`, which
  // is what pay and the live board read.
  function updatePhaseLineQuantity(phaseIndex: number, palletTypeId: string, quantity: number, parts?: number[]) {
    formDirtyRef.current = true;
    setForm((current) => {
      const qty = Math.max(0, Number(quantity) || 0);
      // Keep the breakdown only when it's genuinely several numbers added.
      const keepParts = parts && parts.length > 1 ? parts : undefined;
      const phases = normalizePhases(current.phases).map((phase, index) => {
        if (index !== phaseIndex) return phase;
        const without = (phase.lines ?? []).filter((line) => line.palletTypeId !== palletTypeId);
        const lines = qty === 0 ? without : [...without, { palletTypeId, quantity: qty, ...(keepParts ? { parts: keepParts } : {}) }];
        return { ...phase, lines };
      });
      const withAmounts = phases.map((phase) => ({ ...phase, amount: phasePalletCount(phase, palletTypes) }));
      return { ...current, phases: withAmounts, lines: aggregatePhaseLines(withAmounts) };
    });
  }

  // Supplies are a day total rather than a phase total, so this writes straight
  // to the form instead of going through the phases. A zero drops the line —
  // absent and zero mean the same thing, and not storing it keeps the saved
  // entry to what was actually used.
  function updateSupplyQuantity(supplyTypeId: string, quantity: number) {
    formDirtyRef.current = true;
    setForm((current) => {
      const qty = Math.max(0, Number(quantity) || 0);
      const without = (current.supplies ?? []).filter((line) => line.supplyTypeId !== supplyTypeId);
      return { ...current, supplies: qty === 0 ? without : [...without, { supplyTypeId, quantity: qty }] };
    });
  }

  // Notes are kept per repairer per phase: this updates only the given phase's
  // note on the current form, so it never leaks to other phases or repairers.
  function updatePhaseNotes(phaseIndex: number, value: string) {
    formDirtyRef.current = true;
    setForm((current) => {
      const phases = normalizePhases(current.phases).map((phase, index) => (index === phaseIndex ? { ...phase, notes: value } : phase));
      return { ...current, phases };
    });
  }

  async function saveEntry() {
    // Reuse the id of the entry being edited so this updates that day's record
    // (the cloud upserts by id) instead of piling up duplicate entries that the
    // live board would double-count.
    const entryId = editingEntryId ?? `entry-${Date.now()}`;
    const cleanPhases = normalizePhases(form.phases).map((phase) => ({
      ...phase,
      amount: phasePalletCount(phase, palletTypes),
      lines: (phase.lines ?? []).filter((line) => line.quantity !== 0)
    }));
    // The day-level note is just a summary of the per-phase notes (deduped),
    // kept so the entries list and board still show something at a glance.
    const combinedNotes = Array.from(
      new Set(cleanPhases.map((phase) => (phase.notes ?? "").trim()).filter(Boolean))
    ).join("\n");
    const cleanEntry: DailyEntry = {
      ...form,
      id: entryId,
      notes: combinedNotes,
      manualHours: Number(form.manualHours),
      phases: cleanPhases,
      lines: aggregatePhaseLines(cleanPhases),
      // Absent means none used, so an untouched supply isn't worth storing.
      supplies: (form.supplies ?? []).filter((line) => line.quantity !== 0),
      createdAt: new Date().toISOString(),
      submittedBy: profile?.fullName || profile?.username || undefined,
      submittedById: profile?.id
    };

    // The form loads the repairer's WHOLE day (entryFormData merges their
    // entries across yards), so this save is the whole day. Any other record
    // they have for the same date — e.g. the old one left at a different yard
    // after the Yard dropdown was changed — is now absorbed into this save and
    // must go, or the grid would keep showing the day under the old yard.
    const targetName = normName(nameOfEmployeeId(cleanEntry.employeeId));
    const staleIds = entries
      .filter(
        (entry) =>
          entry.id !== entryId &&
          entry.date === cleanEntry.date &&
          normName(nameOfEmployeeId(entry.employeeId)) === targetName
      )
      .map((entry) => entry.id);
    const staleIdSet = new Set(staleIds);

    setEntries((current) => [cleanEntry, ...current.filter((entry) => entry.id !== entryId && !staleIdSet.has(entry.id))]);
    staleIds.forEach((id) => {
      deletedEntryIdsRef.current.add(id);
      authedFetch(`/api/entries/${id}`, { method: "DELETE" }).catch(() => undefined);
    });
    // Saved — the form now matches the cloud, so it's safe to auto-refresh again.
    formDirtyRef.current = false;
    // Keep the saved numbers on screen (and keep editing this same entry) so the
    // grid totals reflect what was just saved and match the live board.
    setEditingEntryId(entryId);
    setSaveStatus("Saving…");
    showToast(t("Daily grid saved"));

    try {
      const response = await authedFetch("/api/entries", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(cleanEntry)
      });
      const result = await response.json();
      if (result.storage === "cloud" && result.ok === false) {
        setSaveStatus(`Cloud error: ${result.error ?? "unknown"}`);
      } else if (result.storage === "cloud") {
        setSaveStatus("Saved to the cloud");
      } else {
        setSaveStatus(result.sheets?.configured ? "Saved to Sheets" : "Saved locally; cloud not configured");
      }
    } catch {
      setSaveStatus("Saved locally; sync pending");
    }
  }

  async function updateSavedEntry(updatedEntry: DailyEntry) {
    const stampedEntry = {
      ...updatedEntry,
      updatedAt: new Date().toISOString(),
      updatedBy: "Admin"
    };
    // This is the user's own deliberate edit (grid cell, edit modal, repair
    // tool), so any "unsaved typing" hold on the entry form is stale — clear
    // it so the form refreshes and shows these numbers instead of old ones.
    formDirtyRef.current = false;
    setEntries((current) => current.map((entry) => (entry.id === stampedEntry.id ? stampedEntry : entry)));
    setSaveStatus(`Updated entry for ${updatedEntry.date}`);
    try {
      await authedFetch(`/api/entries/${stampedEntry.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(stampedEntry)
      });
    } catch {
      setSaveStatus(`Updated locally; shared sync pending for ${updatedEntry.date}`);
    }
  }

  // Re-stamp every misdated entry (UTC-rollover bug) with the real local date
  // of when it was created. Goes through the normal save path so the change is
  // stamped, synced, and reflected everywhere.
  async function fixMisdatedEntries(): Promise<number> {
    const misdated = findMisdatedEntries(entriesRef.current);
    let fixed = 0;
    for (const entry of misdated) {
      // Re-read the freshest copy each pass so a save landing mid-repair isn't
      // overwritten with stale numbers — the date is already corrected in state,
      // this just persists it and clears the marker.
      const fresh = entriesRef.current.find((item) => item.id === entry.id);
      if (!fresh?.dateCorrectedFrom) continue;
      const { dateCorrectedFrom: _wrongDate, ...cleaned } = fresh;
      await updateSavedEntry(cleaned);
      fixed++;
    }
    return fixed;
  }

  // Wipes the selected repairer's saved entry (or entries — strays included)
  // for the day shown on the entry form, so the correct numbers can be entered
  // fresh. The deletion is tombstoned and pushed to the cloud, so it takes
  // effect on every screen and device, not just this one.
  async function deleteCurrentDayEntry() {
    const employeeName = nameOfEmployeeId(form.employeeId);
    const targetName = normName(employeeName);
    const matching = entries.filter(
      (entry) => entry.date === form.date && normName(nameOfEmployeeId(entry.employeeId)) === targetName
    );
    if (matching.length === 0) return;
    if (!window.confirm(t("Delete {name}'s entry for {date}? Their pallets, phases, and photos for that day will be removed everywhere.", { name: employeeName, date: form.date }))) {
      return;
    }
    const ids = matching.map((entry) => entry.id);
    const idSet = new Set(ids);
    ids.forEach((id) => deletedEntryIdsRef.current.add(id));
    formDirtyRef.current = false;
    setEditingEntryId(null);
    setEntries((current) => current.filter((entry) => !idSet.has(entry.id)));
    // Blank the form immediately so the right numbers can go straight in.
    setForm((current) => ({ ...current, lines: [], phases: normalizePhases([]) }));
    setSaveStatus(`Deleted ${employeeName}'s entry for ${form.date}.`);
    showToast(t("Entry deleted — enter the correct numbers and save"));
    for (const id of ids) {
      authedFetch(`/api/entries/${id}`, { method: "DELETE" }).catch(() => undefined);
    }
  }

  async function deleteSavedEntry(id: string) {
    const entry = entries.find((item) => item.id === id);
    const employee = employeeList.find((item) => item.id === entry?.employeeId);
    if (!entry || !window.confirm(`Delete entry for ${employee?.name ?? "repairer"} on ${entry.date}?`)) {
      return;
    }

    deletedEntryIdsRef.current.add(id);
    setEntries((current) => current.filter((item) => item.id !== id));
    setSaveStatus("Entry deleted.");
    try {
      await authedFetch(`/api/entries/${id}`, { method: "DELETE" });
    } catch {
      setSaveStatus("Entry deleted locally; shared sync pending.");
    }
  }

  async function createCountSheet(input: {
    date: string;
    locationId: string;
    shift: Shift;
    uploadedBy: string;
    notes: string;
    files: File[];
  }) {
    try {
      const compressedFiles = await Promise.all(input.files.map(compressImage));
      const formData = new FormData();
      formData.append("date", input.date);
      formData.append("locationId", input.locationId);
      formData.append("shift", input.shift);
      formData.append("uploadedBy", input.uploadedBy || "Counter");
      formData.append("notes", input.notes);
      compressedFiles.forEach((file) => formData.append("photos", file));
      const response = await authedFetch("/api/count-sheets", { method: "POST", body: formData });
      const result = (await response.json()) as { configured: boolean; storage?: "local"; countSheet?: CountSheet; error?: string };
      if (!response.ok || !result.countSheet) {
        throw new Error(result.error ?? "Count sheet upload failed.");
      }
      setCountSheets((current) => [result.countSheet!, ...current]);
      if (result.configured) {
        return "Count sheet saved to Supabase Storage.";
      }
      return "Count sheet saved to local uploads until Supabase Storage is configured.";
    } catch (error) {
      return error instanceof Error ? error.message : "Count sheet upload failed.";
    }
  }

  async function updateCountSheet(id: string, patch: Partial<CountSheet>) {
    const stampedPatch = { ...patch, updatedAt: new Date().toISOString(), updatedBy: "Admin" };
    setCountSheets((current) => current.map((sheet) => (sheet.id === id ? { ...sheet, ...stampedPatch } : sheet)));

    try {
      await authedFetch(`/api/count-sheets/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status: patch.status,
          notes: patch.notes,
          comments: patch.comments,
          updatedBy: "Admin"
        })
      });
    } catch {
      // Local state remains the source of truth until Supabase is available.
    }
  }

  async function deleteCountSheet(id: string) {
    const sheet = countSheets.find((item) => item.id === id);
    if (!sheet || !window.confirm(`Delete count sheet for ${sheet.date} ${sheet.shift}?`)) {
      return;
    }

    setCountSheets((current) => current.filter((item) => item.id !== id));
    try {
      await authedFetch(`/api/count-sheets/${id}`, { method: "DELETE" });
    } catch {
      // Local delete is still persisted in localStorage.
    }
  }

  // Returns a note to show the admin (e.g. the category was swapped), and
  // throws with the reason when the pallet type wasn't saved. A pallet that
  // only exists on this screen never reaches the other yards and vanishes on
  // the next cloud refresh, so a failed save must never look like a success.
  async function createPalletType(palletType: Omit<PalletType, "id">): Promise<string | void> {
    const localPalletType = { ...palletType, id: `pallet-${Date.now()}` };
    setPalletTypes((current) => [...current, localPalletType]);
    setAdminStatus("Saving pallet type…");
    const dropPlaceholder = () => setPalletTypes((current) => current.filter((item) => item.id !== localPalletType.id));

    let response: Response;
    let result: { configured?: boolean; palletType?: PalletType; error?: string; warning?: string };
    try {
      response = await authedFetch("/api/pallet-types", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(palletType)
      });
      result = await response.json().catch(() => ({}));
    } catch {
      dropPlaceholder();
      setAdminStatus("Pallet type NOT saved — no connection.");
      throw new Error("No connection — the pallet type wasn't saved. Try again.");
    }
    if (!response.ok || !result.palletType) {
      dropPlaceholder();
      const reason = result.error || `The server didn't save it (${response.status}).`;
      setAdminStatus(`Pallet type NOT saved: ${reason}`);
      throw new Error(reason);
    }
    const saved = result.palletType;
    setPalletTypes((current) => current.map((item) => (item.id === localPalletType.id ? saved : item)));
    setAdminStatus(result.configured ? "Pallet type saved to Supabase." : "Pallet type saved to local server storage.");
    return result.warning;
  }

  // Same contract as createPalletType: a note to show, or a throw (and the
  // change undone on screen) when the cloud didn't take it.
  async function updatePalletType(id: string, patch: Partial<PalletType>): Promise<string | void> {
    const before = palletTypes.find((pallet) => pallet.id === id);
    setPalletTypes((current) => current.map((pallet) => (pallet.id === id ? { ...pallet, ...patch } : pallet)));
    setAdminStatus("Saving pallet type…");
    const undo = () => {
      if (before) setPalletTypes((current) => current.map((pallet) => (pallet.id === id ? before : pallet)));
    };

    let response: Response;
    let result: { configured?: boolean; error?: string; warning?: string; category?: PalletType["category"] };
    try {
      response = await authedFetch(`/api/pallet-types/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch)
      });
      result = await response.json().catch(() => ({}));
    } catch {
      undo();
      setAdminStatus("Pallet type NOT updated — no connection.");
      throw new Error("No connection — the change wasn't saved. Try again.");
    }
    if (!response.ok) {
      undo();
      const reason = result.error || `The server didn't save it (${response.status}).`;
      setAdminStatus(`Pallet type NOT updated: ${reason}`);
      throw new Error(reason);
    }
    const savedCategory = result.category;
    if (savedCategory) setPalletTypes((current) => current.map((pallet) => (pallet.id === id ? { ...pallet, category: savedCategory } : pallet)));
    setAdminStatus(result.configured ? "Pallet type updated in Supabase." : "Pallet type updated locally; Supabase not configured.");
    return result.warning;
  }

  async function deletePalletType(id: string) {
    setPalletTypes((current) => current.filter((item) => item.id !== id));
    setAdminStatus("Pallet type deleted locally.");

    try {
      await authedFetch(`/api/pallet-types/${id}`, { method: "DELETE" });
    } catch {
      setAdminStatus("Pallet type deleted locally; sync pending.");
    }
  }

  function logChange(action: string, targetName: string, summary: string) {
    logChangeTo("employee", action, targetName, summary);
  }

  // Generic cloud audit-log writer. Optimistically prepends to the local log so
  // the Cloud tab shows it immediately, then persists to the shared cloud table.
  function logChangeTo(targetType: string, action: string, targetName: string, summary: string) {
    if (!summary) return;
    const entry: ChangeLogEntry = {
      actor: profile?.fullName || profile?.username || "admin",
      action,
      targetType,
      targetName,
      summary
    };
    setChangeLog((current) => [{ ...entry, at: new Date().toISOString() }, ...current]);
    authedFetch("/api/change-log", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(entry)
    }).catch(() => undefined);
  }

  // Resolves false when the cloud refused the save, so the form can say so
  // instead of claiming it saved (a failed photo save used to vanish silently).
  async function saveEmployeeToCloud(employee: Employee): Promise<boolean> {
    try {
      const response = await authedFetch("/api/employees", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(employee)
      });
      const result = (await response.json().catch(() => ({}))) as { ok?: boolean };
      if (response.ok && result.ok !== false) return true;
    } catch {
      // network error: fall through
    }
    setAdminStatus(`Couldn't save ${employee.name} to the cloud. Try again.`);
    return false;
  }

  function createEmployee(employee: Omit<Employee, "id">) {
    // Adding someone back by name lifts their tombstone, so a delete can be
    // undone from the UI rather than being permanent.
    deletedNames.current.delete(rosterNameKey(employee.name));
    const newEmployee: Employee = { ...employee, id: `employee-${Date.now()}`, deletedByAdmin: false };
    setEmployeeList((current) => [...current, newEmployee]);
    setAdminStatus("Repairer saved to the cloud.");
    logChange("created", newEmployee.name, `Added ${rosterRoleName(newEmployee.role)} ${newEmployee.name}`);
    return saveEmployeeToCloud(newEmployee);
  }

  function updateEmployee(id: string, patch: Partial<Employee>) {
    const before = employeeList.find((employee) => employee.id === id);
    // When an admin flips Active/Inactive, record that it was a manual choice so
    // the automatic roster sync never overrides it (on any device, ever).
    const withActive = patch.active !== undefined ? { ...patch, deactivatedByAdmin: !patch.active } : patch;
    // Remember which fields were set by hand so the roster reconcile leaves
    // them alone. Without this an admin's change is undone by the built-in
    // roster on the next browser that loads the app.
    const manualFields = ["locationId", "role", "name", "photoDataUrl", "photoPath", "shift"] as const;
    const touched = manualFields.filter((field) => patch[field] !== undefined);
    const fullPatch =
      touched.length > 0
        ? { ...withActive, adminEdited: Array.from(new Set([...(before?.adminEdited ?? []), ...touched])) }
        : withActive;
    setEmployeeList((current) => current.map((employee) => (employee.id === id ? { ...employee, ...fullPatch } : employee)));
    setAdminStatus("Repairer updated in the cloud.");
    if (before) {
      const updated = { ...before, ...fullPatch };
      logChange("updated", updated.name, describeEmployeeChanges(before, patch, locationList));
      return saveEmployeeToCloud(updated);
    }
    return Promise.resolve(true);
  }

  function deleteEmployee(id: string) {
    const before = employeeList.find((employee) => employee.id === id);
    setEmployeeList((current) => current.filter((item) => item.id !== id));
    if (!before) return;
    // Saved as a tombstone instead of dropping the row. A hard delete came
    // straight back: the built-in roster in lib/data.ts still listed them, so
    // the next device to run the roster reconcile re-created them and pushed
    // that to the cloud. Keeping the record marked deleted is what makes the
    // removal stick everywhere.
    deletedNames.current.add(rosterNameKey(before.name));
    saveEmployeeToCloud({ ...before, active: false, deletedByAdmin: true });
    logChange("deleted", before.name, `Removed ${before.name}`);
  }

  function exportCsv(filteredEntries = entries) {
    const header = [
      "Date",
      "Week",
      "Employee",
      "Location",
      "Shift",
      "Pallet Category",
      "Pallet Description",
      "Rate",
      "Quantity",
      "Line Earned",
      "Gross Piece Pay",
      "Make-up Pay",
      "Compliance Minimum Wage",
      "Daily OT Hours",
      "Total Pay",
      "Photos",
      // Appended rather than reusing "Line Earned": that column is pay, and a
      // cost summed into it would quietly inflate the payroll figure.
      "Supply Cost"
    ];
    const rows = filteredEntries.flatMap((entry) => {
      const employee = employeeList.find((item) => item.id === entry.employeeId)?.name ?? entry.employeeId;
      const location = locationList.find((item) => item.id === entry.locationId)?.name ?? entry.locationId;
      const calc = calculateEntry(entry, palletTypes, settings);
      // The day's count-sheet photo links (matched by date/yard/shift), shown on
      // every line of the entry so each date carries its count-sheet photos.
      const photos = getLinkedCountSheets(countSheets, entry)
        .flatMap((sheet) => sheet.photos.map((photo) => photoCellText(photo.url)))
        .join(" ; ");

      const palletRows = entry.lines.map((line) => {
        const pallet = findPalletType(palletTypes, line.palletTypeId);
        return [
          entry.date,
          getWeekKey(entry.date),
          employee,
          location,
          entry.shift,
          pallet?.category ?? "",
          `${pallet?.code ?? ""} ${pallet?.description ?? ""}`.trim(),
          pallet?.rate ?? 0,
          line.quantity,
          ((pallet?.rate ?? 0) * line.quantity).toFixed(2),
          calc.pieceEarnings.toFixed(2),
          calc.additionalOwed.toFixed(2),
          settings.minimumWage.toFixed(2),
          calc.overtimeHours.toFixed(2),
          calc.totalPay.toFixed(2),
          photos,
          ""
        ];
      });

      // Supplies are a day total, not a per-pallet figure, so they get their
      // own rows. Repeating them on every pallet line would multiply the count
      // by however many pallet types that person touched.
      const supplyRows = (entry.supplies ?? [])
        .filter((line) => line.quantity > 0)
        .map((line) => {
          const supply = supplyTypes.find((item) => item.id === line.supplyTypeId);
          const unitPrice = supply ? supplyPriceOn(supply, entry.date) ?? 0 : 0;
          const cost = line.quantity * unitPrice;
          return [
            entry.date,
            getWeekKey(entry.date),
            employee,
            location,
            entry.shift,
            "Supplies",
            supply?.name ?? line.supplyTypeId,
            canSeeSupplyCost ? unitPrice : "",
            line.quantity,
            // Pay columns stay empty on a supply row: this is money out, and
            // anything summing them should not pick it up.
            "", "", "", "", "", "", "",
            canSeeSupplyCost ? cost.toFixed(2) : ""
          ];
        });

      return [...palletRows, ...supplyRows];
    });

    // This week's totals under the line-by-line data, as its own table with
    // its own header: per person and week, each group (#1, #2, Regular,
    // Block, cut, custom types, Rejects) and an All types row — the same
    // numbers as the panel on the Production Grid card.
    const totalsByPerson = new Map<string, DailyEntry[]>();
    filteredEntries.forEach((entry) => {
      const key = `${entry.employeeId}|${getWeekKey(entry.date)}`;
      totalsByPerson.set(key, [...(totalsByPerson.get(key) ?? []), entry]);
    });
    const totalsRows: (string | number)[][] = [];
    Array.from(totalsByPerson.entries())
      .map(([key, personEntries]) => {
        const [employeeId, week] = key.split("|");
        return { employeeId, week, personEntries, name: employeeList.find((item) => item.id === employeeId)?.name ?? employeeId };
      })
      .sort((a, b) => a.week.localeCompare(b.week) || compareByLastName(a.name, b.name))
      .forEach(({ name, week, personEntries }) => {
        const gradeRows = gradeRowsFor(palletTypes, personEntries, (id) => getResolvedPalletTypeId(palletTypes, id));
        const { groups } = gradeGroups(gradeRows);
        if (groups.length === 0) return;
        for (const group of groups) {
          totalsRows.push([week, name, group.label, group.reject ? -group.qty : group.qty, group.amount.toFixed(2), group.share]);
        }
        totalsRows.push([
          week,
          name,
          "All types",
          personEntries.reduce((total, entry) => total + calculateEntry(entry, palletTypes, settings).quantity, 0),
          gradeRows.reduce((total, row) => total + row.weeklyAmount, 0).toFixed(2),
          ""
        ]);
      });
    const totalsSection = totalsRows.length
      ? [[], ["THIS WEEK'S TOTALS"], ["Week", "Employee", "Group", "Quantity", "Amount", "Share"], ...totalsRows]
      : [];

    const csv = [header, ...rows, ...totalsSection]
      .map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(","))
      .join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `mgp-payroll-${today}.csv`;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  // A downloadable PDF in the same spirit as the paper timecard report: one
  // section per repairer with each day's pallet lines (code, rate, qty, $),
  // a subtotal per day, the person's weekly totals, and a grand total at the
  // end. Same numbers as the grid (calculateEntry/buildReport).
  // amgSheets: each person's live AMG week (by employee id), when the caller
  // has it. With it, every person gets hours worked, hourly pay, bonus and
  // pay + bonus under their table; without it the report is pallets only.
  // amgErrors: why a person's AMG week didn't load, printed in place of it.
  async function exportPdf(
    filteredEntries = entries,
    fileLabel?: string,
    amgSheets?: Record<string, TimecardSheet | undefined>,
    amgErrors?: Record<string, string | undefined>
  ) {
    const { jsPDF } = await import("jspdf");
    const autoTable = (await import("jspdf-autotable")).default;

    const locName = (id: string) => locationList.find((location) => location.id === id)?.name ?? id;
    const usDate = (iso: string) => {
      const [year, month, day] = iso.split("-").map(Number);
      return `${month}/${day}/${year}`;
    };
    const dayName = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString("en-US", { weekday: "short" });
    const sortedDates = filteredEntries.map((entry) => entry.date).sort();
    const rangeLabel = sortedDates.length ? `${usDate(sortedDates[0])}-${usDate(sortedDates[sortedDates.length - 1])}` : "All dates";

    // One bucket per repairer, ordered like the grid: yard first, then last name.
    const byPerson = new Map<string, DailyEntry[]>();
    filteredEntries.forEach((entry) => {
      const group = byPerson.get(entry.employeeId);
      if (group) group.push(entry);
      else byPerson.set(entry.employeeId, [entry]);
    });
    const people = Array.from(byPerson.entries())
      .map(([employeeId, personEntries]) => {
        const name = nameOfEmployeeId(employeeId);
        const report = buildReport(personEntries, palletTypes, employeeList, locationList, settings);
        const perYard = new Map<string, number>();
        personEntries.forEach((entry) => {
          const quantity = calculateEntry(entry, palletTypes, settings).quantity;
          perYard.set(entry.locationId, (perYard.get(entry.locationId) ?? 0) + quantity);
        });
        const primaryYard = Array.from(perYard.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";
        const yards = Array.from(perYard.keys()).sort((a, b) => yardRank(a) - yardRank(b));
        return { employeeId, name, personEntries, report, primaryYard, yards };
      })
      .sort((a, b) => yardRank(a.primaryYard) - yardRank(b.primaryYard) || compareByLastName(a.name, b.name));

    const doc = new jsPDF({ unit: "pt", format: "letter" });
    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    const margin = 40;

    // The round MGP logo in the top-left, rasterized from the site's SVG at
    // print resolution. A fetch/draw failure just means no logo — the report
    // still generates.
    try {
      const svgBlob = await (await fetch("/logo.svg")).blob();
      const objectUrl = URL.createObjectURL(svgBlob);
      try {
        const img = await loadImageElement(objectUrl);
        const canvas = document.createElement("canvas");
        canvas.width = 256;
        canvas.height = 256;
        const context = canvas.getContext("2d");
        if (context) {
          context.drawImage(img, 0, 0, 256, 256);
          doc.addImage(canvas.toDataURL("image/png"), "PNG", margin, 24, 52, 52);
        }
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
    } catch {
      // no logo
    }

    // Document header, laid out like the paper timecard report.
    doc.setFont("helvetica", "bold").setFontSize(16).text("Pallet Production Pay", pageWidth / 2, 48, { align: "center" });
    doc.setFontSize(12).text("Manufacturing Green Products", pageWidth / 2, 70, { align: "center" });
    doc.setFont("helvetica", "normal").setFontSize(9);
    doc.text(rangeLabel, pageWidth - margin, 48, { align: "right" });
    doc.text(new Date().toLocaleString(), pageWidth - margin, 60, { align: "right" });

    let cursorY = 100;
    const grid = { lineColor: [140, 140, 140] as [number, number, number], lineWidth: 0.5 };

    // Every table leaves room at the top of a page for the "(continued)"
    // label, so a person's section that runs onto a second page still says
    // whose it is.
    const tableMargin = { top: 52, left: margin, right: margin, bottom: 40 };
    const finalY = () => (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY;
    const h2 = (value: number) => value.toFixed(2);
    // -0 (a reject line with no rejects) would print as "-$0.00".
    const cash = (value: number) => currency(value || 0);
    const summaryRows: Array<{ name: string; yard: string; pallets: number; earnings: number; sheet?: TimecardSheet; bonus: ReturnType<typeof calculateWeeklyBonus>; amgMissing: string }> = [];

    people.forEach((person, personIndex) => {
      // With AMG data each person gets their own pages; without it the old
      // flowing layout is kept, starting a page only when out of room.
      if (amgSheets ? personIndex > 0 : cursorY > pageHeight - 130) {
        doc.addPage();
        cursorY = 60;
      }
      const firstPage = doc.getNumberOfPages();
      const personTitle = `${person.name.toUpperCase()} — ${person.yards.map(locName).join(" / ")}`;
      doc.setFont("helvetica", "bold").setFontSize(12);
      doc.text(personTitle, margin, cursorY);

      const sheet = amgSheets?.[person.employeeId];
      const amgMissing = amgMissingNote(amgErrors?.[person.employeeId]);
      // Paid hours per day straight from AMG, when it's loaded.
      const amgDayHours = new Map<string, number>((sheet?.days ?? []).map((day) => [day.date, day.summary.total]));

      // Day-by-day pallet lines with a bold subtotal row per day. Hours come
      // from AMG when loaded, else from the hours import; days with neither
      // show a dash rather than a guessed number.
      const body: (string | number)[][] = [];
      const subtotalRows: number[] = [];
      const days = Array.from(new Set(person.personEntries.map((entry) => entry.date))).sort();
      let personHours = 0;
      let personOvertime = 0;
      let anyHours = false;
      for (const day of days) {
        const dayEntries = person.personEntries.filter((entry) => entry.date === day);
        for (const entry of dayEntries) {
          for (const line of entry.lines) {
            const pallet = findPalletType(palletTypes, line.palletTypeId);
            const rate = pallet?.rate ?? 0;
            body.push([
              usDate(day),
              dayName(day),
              locName(entry.locationId),
              `${pallet?.code ?? line.palletTypeId} ${pallet?.description ?? ""}`.trim(),
              cash(rate),
              line.quantity,
              "",
              cash(rate * line.quantity)
            ]);
          }
        }
        const dayReport = buildReport(dayEntries, palletTypes, employeeList, locationList, settings);
        const dayHours = sheet ? amgDayHours.get(day) ?? 0 : dayEntries.reduce((total, entry) => total + (entry.importedHours ?? 0), 0);
        if (!sheet && dayHours > 0) {
          anyHours = true;
          personHours += dayHours;
          personOvertime += Math.max(0, dayHours - settings.dailyOvertimeThreshold);
        }
        subtotalRows.push(body.length);
        body.push([
          usDate(day),
          dayName(day),
          "",
          "Day total",
          "",
          wholeNumber(dayReport.summary.quantity),
          sheet ? h2(dayHours) : dayHours > 0 ? h2(dayHours) : "—",
          cash(dayReport.summary.totalPay)
        ]);
      }
      const totalRowStart = body.length;
      if (anyHours) {
        const hourlyEquivalent = personHours > 0 ? person.report.summary.totalPay / personHours : 0;
        body.push(["", "", "", "Payroll — hourly equivalent", "", "", "", `${currency(hourlyEquivalent)}/hr`]);
        body.push(["", "", "", "Payroll — overtime hours", "", "", h2(personOvertime), ""]);
      }
      body.push([
        "",
        "",
        "",
        // With AMG pay shown below, the pallet total isn't what was paid —
        // AMG paid the hours — so it's labeled as what the pallets earned.
        amgSheets ? "PALLET EARNINGS" : "TOTAL GROSS PAID",
        person.report.summary.makeup > 0 ? `incl. make-up ${currency(person.report.summary.makeup)}` : "",
        wholeNumber(person.report.summary.quantity),
        sheet ? h2(sheet.totals.total) : anyHours ? h2(personHours) : "",
        cash(person.report.summary.totalPay)
      ]);

      // Supplies sit below the gross-paid line, styled apart from it. They're
      // money out, not earnings, and must never read as part of what the
      // person was paid.
      const supplyRowStart = body.length;
      for (const supply of supplyTypes.filter((item) => item.active)) {
        const units = supplyCount(person.personEntries, supply.id);
        if (units === 0) continue;
        // Each day at that day's price (lib/supplyPrices); the rate column
        // shows the price, or "varies" if it changed inside this range.
        const rates = new Set(
          person.personEntries
            .filter((entry) => (entry.supplies ?? []).some((line) => line.supplyTypeId === supply.id && line.quantity))
            .map((entry) => supplyPriceOn(supply, entry.date))
        );
        const onlyRate = rates.size === 1 ? [...rates][0] : undefined;
        body.push([
          "",
          "",
          "",
          `Supplies — ${supply.name}`,
          canSeeSupplyCost ? (onlyRate != null ? currency(onlyRate) : rates.size > 1 ? "varies" : "") : "",
          wholeNumber(units),
          "",
          canSeeSupplyCost ? currency(supplyCostFor(person.personEntries, supply)) : ""
        ]);
      }
      const hasSupplyRows = body.length > supplyRowStart;

      autoTable(doc, {
        head: [["Date", "Day", "Yard", "Pallet", "Rate", "Qty", "Hours", "Amount"]],
        body,
        startY: cursorY + 8,
        margin: tableMargin,
        theme: "grid",
        styles: { font: "helvetica", fontSize: 8, textColor: [20, 20, 20], cellPadding: 3, lineColor: grid.lineColor, lineWidth: grid.lineWidth },
        headStyles: { fillColor: [34, 48, 61], textColor: 255, fontStyle: "bold" },
        columnStyles: {
          0: { cellWidth: 60 },
          1: { cellWidth: 38 },
          2: { cellWidth: 58 },
          4: { halign: "right", cellWidth: 62 },
          5: { halign: "right", cellWidth: 40 },
          6: { halign: "right", cellWidth: 46 },
          7: { halign: "right", cellWidth: 68 }
        },
        didParseCell: (data) => {
          if (data.section !== "body") return;
          if (subtotalRows.includes(data.row.index)) {
            data.cell.styles.fontStyle = "bold";
            data.cell.styles.fillColor = [237, 240, 243];
          }
          if (data.row.index >= totalRowStart) {
            data.cell.styles.fontStyle = "bold";
            data.cell.styles.fillColor = [255, 236, 130];
            if (data.row.index === totalRowStart + (anyHours ? 2 : 0)) data.cell.styles.fontSize = 9;
          }
          // Applied last so it wins over the gold total styling above.
          if (hasSupplyRows && data.row.index >= supplyRowStart) {
            data.cell.styles.fontStyle = "normal";
            data.cell.styles.fillColor = [242, 245, 247];
            data.cell.styles.textColor = [70, 70, 70];
            data.cell.styles.fontSize = 8;
          }
        }
      });
      cursorY = finalY() + 18;

      // This week by grade — the same panel as the person's Production Grid
      // card, kept whole on one page. Grades with nothing are left out.
      {
        const gradeRows = gradeRowsFor(palletTypes, person.personEntries, (id) => getResolvedPalletTypeId(palletTypes, id));
        const { groups } = gradeGroups(gradeRows);
        if (groups.length > 0) {
          const hexRgb = (hex: string): [number, number, number] => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
          const allTypesRow = groups.length;
          autoTable(doc, {
            head: [
              [
                {
                  content: "THIS WEEK'S TOTALS",
                  colSpan: 4,
                  styles: { halign: "left", fillColor: [255, 255, 255], textColor: [20, 20, 20], fontSize: 9, cellPadding: { top: 0, bottom: 4, left: 0, right: 0 }, lineWidth: 0 }
                }
              ],
              ["Grade", "Qty", "Amount", "Share"]
            ],
            body: [
              ...groups.map((group) => [group.label, wholeNumber(group.reject ? -group.qty : group.qty), cash(group.amount), group.share]),
              ["ALL TYPES", wholeNumber(person.report.summary.quantity), cash(gradeRows.reduce((total, row) => total + row.weeklyAmount, 0)), ""]
            ],
            startY: cursorY,
            margin: { ...tableMargin, right: pageWidth - margin - 300 },
            tableWidth: 300,
            pageBreak: "avoid",
            rowPageBreak: "avoid",
            theme: "grid",
            styles: { font: "helvetica", fontSize: 8, textColor: [20, 20, 20], cellPadding: 3, lineColor: grid.lineColor, lineWidth: grid.lineWidth },
            headStyles: { fillColor: [34, 48, 61], textColor: 255, fontStyle: "bold" },
            columnStyles: {
              0: { cellPadding: { top: 3, bottom: 3, left: 14, right: 3 } },
              1: { halign: "right", cellWidth: 50 },
              2: { halign: "right", cellWidth: 70 },
              3: { halign: "right", cellWidth: 56 }
            },
            didParseCell: (data) => {
              if (data.section !== "body") return;
              if (data.row.index === allTypesRow) {
                data.cell.styles.fontStyle = "bold";
                data.cell.styles.fillColor = [42, 107, 64];
                data.cell.styles.textColor = 255;
                if (data.column.index === 0) data.cell.styles.cellPadding = 3;
                return;
              }
              const group = groups[data.row.index];
              if (data.column.index === 0) {
                data.cell.styles.fontStyle = "bold";
                data.cell.styles.textColor = hexRgb(group.color);
              }
              if (group.reject && (data.column.index === 1 || data.column.index === 2)) data.cell.styles.textColor = [180, 35, 24];
            },
            // A colored dot before each grade name, matching the screen.
            didDrawCell: (data) => {
              if (data.section !== "body" || data.column.index !== 0 || data.row.index === allTypesRow) return;
              doc.setFillColor(...hexRgb(groups[data.row.index].color));
              doc.circle(data.cell.x + 7, data.cell.y + data.cell.height / 2, 2.6, "F");
            }
          });
          cursorY = finalY() + 18;
        }
      }

      if (amgSheets) {
        const wage = sheet?.wage ?? null;
        const bonus = sheet ? calculateWeeklyBonus(person.report.summary.totalPay, sheet) : null;
        summaryRows.push({
          name: person.name,
          yard: person.yards.map(locName).join(" / "),
          pallets: person.report.summary.quantity,
          earnings: person.report.summary.totalPay,
          sheet,
          bonus,
          amgMissing
        });

        // Their AMG time clock for the week, laid out like AMG's Timecard:
        // every WORK / BRK / LUNCH segment with its in and out, a shaded day
        // total under each day, and the week's totals at the end. The title
        // is part of the table so it can never be stranded on another page,
        // and the table moves whole to the next page rather than splitting
        // when it would fit there.
        if (sheet && sheet.days.length > 0) {
          const clockBody: string[][] = [];
          const clockDayRows = new Set<number>();
          for (const day of sheet.days) {
            if (day.absent) {
              clockDayRows.add(clockBody.length);
              clockBody.push([usDate(day.date), dayName(day.date), "Absent", "", "", "0.00", "0.00", "0.00", "0.00", "0.00", "0.00"]);
              continue;
            }
            day.segments.forEach((segment, index) => {
              clockBody.push([
                index === 0 ? usDate(day.date) : "",
                index === 0 ? dayName(day.date) : "",
                segment.cat,
                segment.start,
                segment.stop,
                h2(segment.hours),
                h2(segment.reg),
                h2(segment.ot1),
                h2(segment.ot2),
                h2(segment.unpaid),
                h2(segment.total)
              ]);
            });
            clockDayRows.add(clockBody.length);
            clockBody.push([
              usDate(day.date),
              dayName(day.date),
              "Day total",
              "",
              "",
              h2(day.summary.hours),
              h2(day.summary.reg),
              h2(day.summary.ot1),
              h2(day.summary.ot2),
              h2(day.summary.unpaid),
              h2(day.summary.total)
            ]);
          }
          const clockTotalRow = clockBody.length;
          clockBody.push(["", "", "WEEK TOTAL", "", "", h2(sheet.totals.hours), h2(sheet.totals.reg), h2(sheet.totals.ot1), h2(sheet.totals.ot2), h2(sheet.totals.unpaid), h2(sheet.totals.total)]);

          autoTable(doc, {
            head: [
              [
                {
                  content: `AMG TIME CLOCK${sheet.jobLabel ? ` — ${sheet.jobLabel}` : ""}`,
                  colSpan: 11,
                  styles: { halign: "left", fillColor: [255, 255, 255], textColor: [20, 20, 20], fontSize: 9, cellPadding: { top: 0, bottom: 4, left: 0, right: 0 }, lineWidth: 0 }
                }
              ],
              ["Date", "Day", "Cat", "In", "Out", "Hours", "REG", "OT1", "OT2", "Unpaid", "Total"]
            ],
            body: clockBody,
            startY: cursorY,
            margin: tableMargin,
            pageBreak: "avoid",
            rowPageBreak: "avoid",
            showHead: "everyPage",
            theme: "grid",
            styles: { font: "helvetica", fontSize: 7.5, textColor: [20, 20, 20], cellPadding: 2.4, lineColor: grid.lineColor, lineWidth: grid.lineWidth, halign: "right" },
            headStyles: { fillColor: [34, 48, 61], textColor: 255, fontStyle: "bold", halign: "center" },
            columnStyles: {
              0: { halign: "left", cellWidth: 58 },
              1: { halign: "left", cellWidth: 34 },
              2: { halign: "left", cellWidth: 56 },
              3: { halign: "center", cellWidth: 56 },
              4: { halign: "center", cellWidth: 56 }
            },
            didParseCell: (data) => {
              if (data.section !== "body") return;
              if (clockDayRows.has(data.row.index)) {
                data.cell.styles.fontStyle = "bold";
                data.cell.styles.fillColor = [237, 240, 243];
              }
              if (data.row.index === clockTotalRow) {
                data.cell.styles.fontStyle = "bold";
                data.cell.styles.fillColor = [226, 229, 233];
              }
            }
          });
          cursorY = finalY() + 14;
        }

        // Hours → total gross paid → bonus → gross + bonus, from AMG. The bonus
        // is the AMG total gross paid less the pallet earnings, floored at $0
        // (changed Oct 2026 at MGP's direction).
        const payBody: string[][] = [];
        if (!sheet || !wage || !bonus) {
          payBody.push(["Hours / total gross paid / bonus", !sheet ? amgMissing : "No hourly wage on file in AMG for this week", ""]);
        } else {
          const tiers = [
            `${h2(sheet.totals.reg)} reg × ${currency(wage.rate)}`,
            sheet.totals.ot1 > 0 ? `${h2(sheet.totals.ot1)} OT × ${currency(wage.ot1Rate)}` : "",
            sheet.totals.ot2 > 0 ? `${h2(sheet.totals.ot2)} DT × ${currency(wage.ot2Rate)}` : ""
          ].filter(Boolean);
          payBody.push(["Hours worked", `Reg ${h2(sheet.totals.reg)}  ·  OT ${h2(sheet.totals.ot1)}  ·  DT ${h2(sheet.totals.ot2)}`, `${h2(sheet.totals.total)} hrs`]);
          payBody.push(["Total gross paid", tiers.join("  +  "), currency(wage.gross)]);
          payBody.push([
            "Bonus",
            `Total gross paid ${currency(bonus.gross)}  -  Pallets ${currency(bonus.pieceRate)}` +
              (bonus.atFloor ? `  =  ${currency(bonus.difference)}, so $0` : ""),
            currency(bonus.bonus)
          ]);
          payBody.push(["TOTAL GROSS PAID + BONUS", `${currency(wage.gross)}  +  ${currency(bonus.bonus)}`, currency(wage.gross + bonus.bonus)]);
        }
        autoTable(doc, {
          body: payBody,
          startY: cursorY,
          margin: tableMargin,
          pageBreak: "avoid",
          theme: "grid",
          styles: { font: "helvetica", fontSize: 8.5, textColor: [20, 20, 20], cellPadding: 4, lineColor: grid.lineColor, lineWidth: grid.lineWidth },
          columnStyles: {
            0: { cellWidth: 100, fontStyle: "bold" },
            2: { halign: "right", cellWidth: 84, fontStyle: "bold" }
          },
          didParseCell: (data) => {
            if (payBody.length > 1 && data.row.index === payBody.length - 1) {
              data.cell.styles.fontStyle = "bold";
              data.cell.styles.fontSize = 10;
              data.cell.styles.fillColor = [206, 234, 214];
            }
          }
        });
        cursorY = finalY() + 24;

        // Any page this person ran onto says whose it is.
        const lastPage = doc.getNumberOfPages();
        for (let page = firstPage + 1; page <= lastPage; page++) {
          doc.setPage(page);
          doc.setFont("helvetica", "bold").setFontSize(10).setTextColor(90);
          doc.text(`${personTitle} (continued)`, margin, 36);
          doc.setTextColor(0);
        }
        doc.setPage(lastPage);
      } else {
        cursorY += 6;
      }
    });

    // Grand total across everyone, like the report's closing gross line.
    const totalReport = buildReport(filteredEntries, palletTypes, employeeList, locationList, settings);
    if (amgSheets) {
      // A closing page with everyone side by side: pallets, hours, pay,
      // bonus and pay + bonus, and the totals across the crew.
      doc.addPage();
      doc.setFont("helvetica", "bold").setFontSize(13).text("Week Summary", margin, 50);
      doc.setFont("helvetica", "normal").setFontSize(9).text(rangeLabel, pageWidth - margin, 50, { align: "right" });
      const total = { pallets: 0, earnings: 0, hours: 0, pay: 0, bonus: 0 };
      const missingRows = new Set<number>();
      const body: (string | { content: string; colSpan: number; styles: { halign: "left"; textColor: [number, number, number] } })[][] = [];
      summaryRows.forEach((row) => {
        total.pallets += row.pallets;
        total.earnings += row.earnings;
        const wage = row.sheet?.wage;
        if (!row.sheet || !wage || !row.bonus) {
          missingRows.add(body.length);
          body.push([
            row.name,
            row.yard,
            wholeNumber(row.pallets),
            cash(row.earnings),
            { content: !row.sheet ? row.amgMissing : "No hourly wage in AMG", colSpan: 4, styles: { halign: "left", textColor: [150, 60, 40] } }
          ]);
          return;
        }
        total.hours += row.sheet.totals.total;
        total.pay += wage.gross;
        total.bonus += row.bonus.bonus;
        body.push([row.name, row.yard, wholeNumber(row.pallets), cash(row.earnings), h2(row.sheet.totals.total), currency(wage.gross), currency(row.bonus.bonus), currency(wage.gross + row.bonus.bonus)]);
      });
      const totalRow = body.length;
      body.push(["TOTAL", "", wholeNumber(total.pallets), cash(total.earnings), h2(total.hours), currency(total.pay), currency(total.bonus), currency(total.pay + total.bonus)]);
      autoTable(doc, {
        head: [["Employee", "Yard", "Pallets", "Pallet Earnings", "Hours", "Total Gross Paid", "Bonus", "Gross + Bonus"]],
        body,
        startY: 62,
        margin: tableMargin,
        theme: "grid",
        styles: { font: "helvetica", fontSize: 8.5, textColor: [20, 20, 20], cellPadding: 4, lineColor: grid.lineColor, lineWidth: grid.lineWidth, halign: "right" },
        headStyles: { fillColor: [34, 48, 61], textColor: 255, fontStyle: "bold", halign: "center" },
        columnStyles: { 0: { halign: "left", fontStyle: "bold" }, 1: { halign: "left" }, 7: { fontStyle: "bold" } },
        didParseCell: (data) => {
          if (data.section !== "body") return;
          if (data.row.index === totalRow) {
            data.cell.styles.fontStyle = "bold";
            data.cell.styles.fontSize = 9.5;
            data.cell.styles.fillColor = [206, 234, 214];
          } else if (data.row.index % 2 === 1) {
            data.cell.styles.fillColor = [246, 248, 250];
          }
        }
      });
      if (missingRows.size > 0) {
        doc.setFont("helvetica", "normal").setFontSize(8).setTextColor(90);
        doc.text(
          `Hours, pay and bonus totals leave out ${missingRows.size} ${missingRows.size === 1 ? "person" : "people"} with no AMG hours or wage for the week.`,
          margin,
          finalY() + 14
        );
        doc.setTextColor(0);
      }
    } else {
      if (cursorY > pageHeight - 70) {
        doc.addPage();
        cursorY = 50;
      }
      doc.setFont("helvetica", "bold").setFontSize(11);
      doc.text(`TOTAL — ${wholeNumber(totalReport.summary.quantity)} pallets — Gross Paid ${cash(totalReport.summary.totalPay)}`, margin, cursorY);
    }

    // Page numbers.
    const pages = doc.getNumberOfPages();
    for (let page = 1; page <= pages; page++) {
      doc.setPage(page);
      doc.setFont("helvetica", "normal").setFontSize(8).setTextColor(120);
      doc.text(`Page ${page} of ${pages}`, pageWidth / 2, pageHeight - 18, { align: "center" });
      doc.setTextColor(0);
    }

    const labelSlug = fileLabel ? `${fileLabel.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-")}-` : "";
    doc.save(`mgp-pallet-pay-${labelSlug}${sortedDates[0] ?? today}.pdf`);
  }

  // Build a multi-sheet .xlsx from the (filtered) entries so accounting gets the
  // information cleanly separated: a summary, payroll per employee, the raw
  // per-pallet-line detail, and rollups by pallet type, yard, and day. Uses the
  // same numbers as calculateEntry/buildReport, so it matches the on-screen totals.
  // amgSheets: each person's live AMG week (by employee id), when the caller
  // has it — adds a Pay & Bonus tab and each person's time clock + pay block.
  // amgErrors: why a person's AMG week didn't load, printed in place of it.
  async function exportExcel(
    filteredEntries = entries,
    amgSheets?: Record<string, TimecardSheet | undefined>,
    amgErrors?: Record<string, string | undefined>
  ) {
    const ExcelJSModule = await import("exceljs");
    // The browser build may expose the API on `default` or on the module itself.
    const ExcelJS = ((ExcelJSModule as unknown as { default?: typeof ExcelJSModule }).default ?? ExcelJSModule) as typeof ExcelJSModule;
    const report = buildReport(filteredEntries, palletTypes, employeeList, locationList, settings);
    const money = (value: number) => Number((Number(value) || 0).toFixed(2));
    const locName = (id: string) => locationList.find((location) => location.id === id)?.name ?? id;
    const sortedDates = filteredEntries.map((entry) => entry.date).sort();
    const rangeLabel = sortedDates.length ? `${sortedDates[0]} to ${sortedDates[sortedDates.length - 1]}` : "All dates";

    const workbook = new ExcelJS.Workbook();
    // A plain data sheet: header row (bold), then rows, with column widths and an
    // optional autofilter — matches the previous export's look.
    const addSheet = (name: string, header: (string | number)[], rows: (string | number)[][], widths: number[], filter = false) => {
      const sheet = workbook.addWorksheet(name);
      sheet.columns = widths.map((width) => ({ width }));
      sheet.addRow(header);
      sheet.getRow(1).font = { bold: true };
      rows.forEach((row) => sheet.addRow(row));
      if (filter && rows.length > 0) {
        sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: rows.length + 1, column: header.length } };
      }
      return sheet;
    };

    const summary = workbook.addWorksheet("Summary");
    summary.columns = [{ width: 24 }, { width: 42 }];
    [
      ["MGP Pallet Repair — Production & Payroll Export"],
      ["Date range", rangeLabel],
      ["Generated", new Date().toLocaleString()],
      ["Entries", filteredEntries.length],
      [],
      ["Total Pallets", report.summary.quantity],
      ["Employees", report.byEmployee.length],
      ["Piece Pay", money(report.summary.piecePay)],
      ["Make-up Pay", money(report.summary.makeup)],
      ["Total Payroll", money(report.summary.totalPay)]
    ].forEach((row) => summary.addRow(row));
    summary.getRow(1).font = { bold: true, size: 13 };

    // Everyone's hours → pay → bonus → pay + bonus on one tab. Pay is what AMG
    // paid for the hours; the bonus is pallet earnings less the wages for
    // the week, floored at $0; pay + bonus is what
    // the person takes home. The last three columns are live formulas so the
    // math can be checked (and re-run) in the sheet itself.
    if (amgSheets) {
      const peopleIds = Array.from(new Set(filteredEntries.map((entry) => entry.employeeId)));
      const payPeople = peopleIds
        .map((id) => {
          const found = employeeList.find((item) => item.id === id);
          const personEntries = filteredEntries.filter((entry) => entry.employeeId === id);
          const pallets = buildReport(personEntries, palletTypes, employeeList, locationList, settings).summary.totalPay;
          return { id, name: found?.name ?? id.replaceAll("-", " "), yard: locName(found?.locationId ?? personEntries[0]?.locationId ?? ""), pallets };
        })
        .sort((a, b) => compareByLastName(a.name, b.name));
      const paySheet = workbook.addWorksheet("Pay & Bonus");
      paySheet.columns = [22, 12, 11, 10, 10, 10, 10, 12, 13, 12, 14, 56].map((width) => ({ width }));
      const payBorder = { style: "thin" as const, color: { argb: "FFB9C2CC" } };
      const boxRow = (row: ReturnType<typeof paySheet.addRow>, columns: number) => {
        for (let column = 1; column <= columns; column += 1) {
          row.getCell(column).border = { top: payBorder, left: payBorder, bottom: payBorder, right: payBorder };
        }
      };
      const title = paySheet.addRow([`Pay & Bonus — ${rangeLabel}`]);
      title.font = { bold: true, size: 13 };
      paySheet.addRow([]);
      const header = paySheet.addRow(["Employee", "Yard", "Hours Worked", "Reg Hrs", "OT Hrs", "DT Hrs", "Rate", "Total Gross Paid (AMG)", "Pallet Earnings", "Bonus", "Gross + Bonus", "Note"]);
      const cols = 12;
      header.height = 32;
      for (let column = 1; column <= cols; column += 1) {
        const cell = header.getCell(column);
        cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF22303D" } };
        cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
      }
      boxRow(header, cols);
      const moneyFmt = '"$"#,##0.00';
      const firstDataRow = paySheet.rowCount + 1;
      for (const person of payPeople) {
        const sheet = amgSheets[person.id];
        const bonus = sheet ? calculateWeeklyBonus(person.pallets, sheet) : null;
        let row;
        if (!sheet || !sheet.wage || !bonus) {
          row = paySheet.addRow([person.name, person.yard, null, null, null, null, null, null, money(person.pallets), null, null,
            !sheet ? amgMissingNote(amgErrors?.[person.id]) : "No hourly wage on file in AMG for this week"]);
          row.getCell(12).font = { color: { argb: "FF963C28" } };
        } else {
          row = paySheet.addRow([
            person.name, person.yard,
            sheet.totals.total, sheet.totals.reg, sheet.totals.ot1, sheet.totals.ot2,
            sheet.wage.rate, money(sheet.wage.gross), money(person.pallets)
          ]);
          const r = row.number;
          // Bonus = AMG Total Gross Paid - pallet earnings, never below $0.
          row.getCell(10).value = { formula: `MAX(0,H${r}-I${r})`, result: bonus.bonus };
          row.getCell(11).value = { formula: `H${r}+J${r}`, result: money(sheet.wage.gross + bonus.bonus) };
          row.getCell(12).value = bonus.atFloor ? "Pallets at or above the AMG total gross paid, so bonus is $0" : "";
        }
        row.getCell(1).font = { bold: true };
        row.getCell(11).font = { bold: true };
        if ((row.number - firstDataRow) % 2 === 1) {
          for (let column = 1; column <= cols; column += 1) row.getCell(column).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF3F7FA" } };
        }
        boxRow(row, cols);
      }
      const lastDataRow = paySheet.rowCount;
      if (lastDataRow >= firstDataRow) {
        const totals = paySheet.addRow(["TOTAL"]);
        for (const column of [3, 4, 5, 6, 8, 9, 10, 11]) {
          const letter = String.fromCharCode(64 + column);
          totals.getCell(column).value = { formula: `SUM(${letter}${firstDataRow}:${letter}${lastDataRow})` };
        }
        totals.font = { bold: true };
        for (let column = 1; column <= cols; column += 1) totals.getCell(column).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFCEEAD6" } };
        boxRow(totals, cols);
      }
      for (let r = firstDataRow; r <= paySheet.rowCount; r += 1) {
        const row = paySheet.getRow(r);
        for (const column of [3, 4, 5, 6]) row.getCell(column).numFmt = "0.00";
        for (const column of [7, 8, 9, 10, 11]) row.getCell(column).numFmt = moneyFmt;
      }
      paySheet.views = [{ state: "frozen", ySplit: header.number }];
    }

    addSheet(
      "Payroll by Employee",
      ["Employee", "Yard", "Shift", "Total Pallets", "Paid Hours", "Piece Pay", "Make-up Pay", "Daily OT Hrs", "Weekly OT Hrs", "Total Pay"],
      report.byEmployee.map((row) => [
        row.employee.name, locName(row.employee.locationId), row.employee.shift ?? "",
        row.quantity, money(row.hours), money(row.piecePay), money(row.makeup),
        money(row.dailyOvertime), money(row.weeklyOvertime), money(row.totalPay)
      ]),
      [20, 12, 7, 13, 11, 11, 12, 12, 13, 11],
      true
    );

    addSheet(
      "Production Detail",
      ["Date", "Week", "Employee", "Yard", "Shift", "Pallet Category", "Pallet Name", "Rate", "Quantity", "Line Earned"],
      filteredEntries.flatMap((entry) => {
        const employeeName = employeeList.find((employee) => employee.id === entry.employeeId)?.name ?? entry.employeeId;
        const yard = locName(entry.locationId);
        return entry.lines.map((line) => {
          const pallet = findPalletType(palletTypes, line.palletTypeId);
          const rate = Number(pallet?.rate ?? 0);
          return [entry.date, getWeekKey(entry.date), employeeName, yard, entry.shift, pallet?.category ?? "", `${pallet?.code ?? ""} ${pallet?.description ?? ""}`.trim(), rate, line.quantity, money(rate * line.quantity)];
        });
      }),
      [12, 12, 20, 12, 7, 15, 34, 7, 10, 12],
      true
    );

    addSheet(
      "By Pallet Type",
      ["Pallet Category", "Pallet Name", "Total Quantity", "Total Piece Pay"],
      report.byPallet.map((row) => [row.category, row.label, row.quantity, money(row.piecePay)]),
      [15, 34, 14, 15],
      true
    );

    // Supplies get their own tab rather than columns on the pallet tabs: they
    // are a day total per person, so repeating them beside each pallet line
    // would multiply the count by however many pallet types were touched.
    {
      const activeSupplies = supplyTypes.filter((supply) => supply.active);
      const supplyRows: (string | number)[][] = [];
      for (const entry of filteredEntries) {
        for (const line of entry.supplies ?? []) {
          if (line.quantity <= 0) continue;
          const supply = activeSupplies.find((item) => item.id === line.supplyTypeId);
          if (!supply) continue;
          supplyRows.push([
            entry.date,
            employeeList.find((item) => item.id === entry.employeeId)?.name ?? entry.employeeId,
            locName(entry.locationId),
            supply.name,
            line.quantity,
            supply.unit,
            canSeeSupplyCost && supplyPriceOn(supply, entry.date) != null ? money(supplyPriceOn(supply, entry.date) ?? 0) : "",
            canSeeSupplyCost && supplyPriceOn(supply, entry.date) != null ? money(line.quantity * (supplyPriceOn(supply, entry.date) ?? 0)) : ""
          ]);
        }
      }
      addSheet(
        "Supplies",
        ["Date", "Repairer", "Yard", "Supply", "Quantity", "Unit", "Unit Cost", "Cost"],
        supplyRows,
        [12, 26, 14, 22, 11, 10, 12, 12],
        true
      );
    }

    // One tab per repairer, named "Last name, First — Yard" and ordered
    // alphabetically by last name, each holding that person's week in the same
    // shape as the on-screen grid.
    const gridDays = Array.from(new Set(filteredEntries.map((entry) => entry.date))).sort();
    // One tab per repairer holding their whole week, matching the Production
    // Grid. The tab is named for the yard they worked most; a week split across
    // yards carries the yard for each day in a row under the dates.
    const gridCrew = Array.from(
      filteredEntries
        .reduce((map, entry) => {
          const bucket = map.get(entry.employeeId) ?? { employeeId: entry.employeeId, rows: [] as DailyEntry[] };
          bucket.rows.push(entry);
          map.set(entry.employeeId, bucket);
          return map;
        }, new Map<string, { employeeId: string; rows: DailyEntry[] }>())
        .values()
    )
      .map((row) => {
        const found = employeeList.find((item) => item.id === row.employeeId);
        const perYard = new Map<string, number>();
        for (const entry of row.rows) {
          perYard.set(entry.locationId, (perYard.get(entry.locationId) ?? 0) + entry.lines.reduce((total, line) => total + Number(line.quantity || 0), 0));
        }
        const primaryYard =
          Array.from(perYard.entries()).sort((a, b) => b[1] - a[1] || yardRank(a[0]) - yardRank(b[0]))[0]?.[0] ?? found?.locationId ?? "";
        const yardByDay = new Map<string, string[]>();
        for (const entry of row.rows) {
          const list = yardByDay.get(entry.date) ?? [];
          if (!list.includes(entry.locationId)) list.push(entry.locationId);
          yardByDay.set(entry.date, list);
        }
        return {
          employee: {
            ...(found ?? { id: row.employeeId, name: row.employeeId.replaceAll("-", " "), shift: "AM" as Shift, active: true }),
            locationId: primaryYard
          } as Employee,
          rows: row.rows,
          yardsWorked: Array.from(perYard.keys()).sort((a, b) => yardRank(a) - yardRank(b)),
          yardByDay
        };
      })
      .sort((a, b) => compareByLastName(a.employee.name, b.employee.name));
    // Excel caps tab names at 31 characters and rejects : \ / ? * [ ], so the
    // name is sanitised, trimmed and made unique.
    const usedTabNames = new Set<string>();
    const tabName = (name: string, yard: string) => {
      const base = `${name} - ${yard}`.replace(/[:\\/?*[\]]/g, "-").slice(0, 31).trim();
      let candidate = base || "Repairer";
      let suffix = 2;
      while (usedTabNames.has(candidate.toLowerCase())) {
        const room = 31 - String(suffix).length - 1;
        candidate = `${base.slice(0, room)} ${suffix}`;
        suffix += 1;
      }
      usedTabNames.add(candidate.toLowerCase());
      return candidate;
    };
    for (const { employee, rows: employeeEntries, yardsWorked, yardByDay } of gridCrew) {
      const gridSheet = workbook.addWorksheet(tabName(employee.name, locName(employee.locationId)));
      const moneyFormat = '"$"#,##0.00';
      // Layout: pallet code | description | rate, then a quantity and a dollar
      // column for each day, then the weekly block. Two header rows — weekday
      // over the date — with each day's pair merged across them.
      gridSheet.columns = [
        { width: 16 },
        { width: 26 },
        { width: 9 },
        ...gridDays.flatMap(() => [{ width: 9 }, { width: 12 }]),
        { width: 22 },
        { width: 10 },
        { width: 12 }
      ];
      const firstDayCol = 4;
      const weeklyCol = firstDayCol + gridDays.length * 2;

      const titleRow = gridSheet.addRow([`${employee.name} — ${locName(employee.locationId)} · ${employee.shift ?? ""}`.trim()]);
      titleRow.font = { bold: true, size: 13 };

      const dayNameRow = gridSheet.addRow([]);
      const dayDateRow = gridSheet.addRow([]);
      dayNameRow.getCell(1).value = "";
      gridDays.forEach((day, index) => {
        const column = firstDayCol + index * 2;
        const date = new Date(`${day}T12:00:00`);
        dayNameRow.getCell(column).value = date.toLocaleDateString(undefined, { weekday: "long" });
        dayDateRow.getCell(column).value = date.toLocaleDateString(undefined, { month: "2-digit", day: "2-digit", year: "2-digit" });
        gridSheet.mergeCells(dayNameRow.number, column, dayNameRow.number, column + 1);
        gridSheet.mergeCells(dayDateRow.number, column, dayDateRow.number, column + 1);
      });
      dayNameRow.getCell(weeklyCol).value = "Weekly";
      gridSheet.mergeCells(dayNameRow.number, weeklyCol, dayNameRow.number, weeklyCol + 2);
      // Which yard each day was worked at, when the week spans more than one.
      if (yardsWorked.length > 1) {
        const yardRow = gridSheet.addRow([]);
        yardRow.getCell(1).value = "Yard";
        gridDays.forEach((day, index) => {
          const column = firstDayCol + index * 2;
          yardRow.getCell(column).value = (yardByDay.get(day) ?? []).map((id) => locName(id)).join(" / ");
          gridSheet.mergeCells(yardRow.number, column, yardRow.number, column + 1);
        });
        yardRow.font = { bold: true };
        yardRow.alignment = { horizontal: "center" };
      }
      dayDateRow.getCell(1).value = "Pallet Type";
      dayDateRow.getCell(3).value = "Rate";
      dayDateRow.getCell(weeklyCol + 1).value = "Qty";
      dayDateRow.getCell(weeklyCol + 2).value = "Amount";
      const lastColumn = weeklyCol + 2;
      // Shade a whole row across the table's width. Alternating bands make a
      // wide day-by-day sheet readable across; without them the eye loses the
      // line somewhere around Thursday.
      type GridRow = ReturnType<typeof gridSheet.addRow>;
      const shadeRow = (row: GridRow, argb: string) => {
        for (let column = 1; column <= lastColumn; column += 1) {
          row.getCell(column).fill = { type: "pattern", pattern: "solid", fgColor: { argb } };
        }
      };
      const outline = (row: GridRow) => {
        for (let column = 1; column <= lastColumn; column += 1) {
          row.getCell(column).border = {
            top: { style: "thin", color: { argb: "FFB9C2CC" } },
            left: { style: "thin", color: { argb: "FFB9C2CC" } },
            bottom: { style: "thin", color: { argb: "FFB9C2CC" } },
            right: { style: "thin", color: { argb: "FFB9C2CC" } }
          };
        }
      };
      [dayNameRow, dayDateRow].forEach((row) => {
        row.font = { bold: true };
        row.alignment = { horizontal: "center" };
        shadeRow(row, "FFDDE7EE");
        outline(row);
      });

      // Every pallet type, in the configured order, whether or not this repairer
      // made it — a rate sheet as much as a production sheet, so a blank line is
      // itself information.
      let bandIndex = 0;
      const dayQtyTotals = gridDays.map(() => 0);
      const dayPayTotals = gridDays.map(() => 0);
      for (const pallet of palletTypes) {
        const rate = Number(pallet.rate ?? 0);
        const perDay = gridDays.map((day) =>
          employeeEntries
            .filter((entry) => entry.date === day)
            .reduce(
              (total, entry) =>
                total +
                entry.lines.reduce(
                  (lineTotal, line) => lineTotal + (getResolvedPalletTypeId(palletTypes, line.palletTypeId) === pallet.id ? Number(line.quantity || 0) : 0),
                  0
                ),
              0
            )
        );
        const weeklyQty = perDay.reduce((total, quantity) => total + quantity, 0);
        const row = gridSheet.addRow([
          pallet.code,
          pallet.description,
          rate,
          ...perDay.flatMap((quantity, index) => {
            const amount = money(quantity * rate);
            // QC deductions come back as a negative rate, so the quantity stays
            // positive and only the money goes down — the same as the paper sheet.
            dayQtyTotals[index] += pallet.category === "QC Deductions" ? -quantity : quantity;
            dayPayTotals[index] += amount;
            return [quantity, amount];
          }),
          pallet.description || pallet.code,
          weeklyQty,
          money(weeklyQty * rate)
        ]);
        row.getCell(3).numFmt = moneyFormat;
        gridDays.forEach((_day, index) => {
          row.getCell(firstDayCol + index * 2 + 1).numFmt = moneyFormat;
        });
        row.getCell(weeklyCol + 2).numFmt = moneyFormat;
        outline(row);
        if (bandIndex % 2 === 1) shadeRow(row, "FFF3F7FA");
        bandIndex += 1;
      }

      const totalsRow = gridSheet.addRow([
        "TOTAL",
        "",
        "",
        ...dayQtyTotals.flatMap((quantity, index) => [quantity, money(dayPayTotals[index])]),
        "",
        dayQtyTotals.reduce((total, quantity) => total + quantity, 0),
        money(dayPayTotals.reduce((total, amount) => total + amount, 0))
      ]);
      totalsRow.font = { bold: true };
      gridDays.forEach((_day, index) => {
        totalsRow.getCell(firstDayCol + index * 2 + 1).numFmt = moneyFormat;
      });
      totalsRow.getCell(weeklyCol + 2).numFmt = moneyFormat;
      shadeRow(totalsRow, "FFFFF2CC");
      outline(totalsRow);

      // Supplies sit under the TOTAL row on the person's own tab, the same
      // place the Production Grid puts them. A separate tab alone meant
      // reading someone's week in one place and what they burned through in
      // another; this keeps a repairer's numbers together.
      const activeSupplies = supplyTypes.filter((supply) => supply.active);
      if (activeSupplies.length > 0) {
        const supplyHeader = gridSheet.addRow(["SUPPLIES"]);
        supplyHeader.font = { bold: true };
        shadeRow(supplyHeader, "FFE8EEF3");
        outline(supplyHeader);

        const supplyDayCost = gridDays.map(() => 0);
        let supplyBand = 0;
        for (const supply of activeSupplies) {
          // One price per week: price changes always start on a Monday.
          const unitCost = supplyPriceOn(supply, gridDays[0]) ?? 0;
          const perDay = gridDays.map((day) => supplyCount(employeeEntries.filter((entry) => entry.date === day), supply.id));
          const weeklyQty = perDay.reduce((total, quantity) => total + quantity, 0);
          const row = gridSheet.addRow([
            "",
            supply.name,
            canSeeSupplyCost ? unitCost : "",
            ...perDay.flatMap((quantity, index) => {
              const amount = money(quantity * unitCost);
              supplyDayCost[index] += amount;
              // Cost columns stay empty for a manager; the counts do not.
              return [quantity, canSeeSupplyCost ? amount : ""];
            }),
            `per ${supply.unit}`,
            weeklyQty,
            canSeeSupplyCost ? money(weeklyQty * unitCost) : ""
          ]);
          if (canSeeSupplyCost) {
            row.getCell(3).numFmt = moneyFormat;
            gridDays.forEach((_day, index) => {
              row.getCell(firstDayCol + index * 2 + 1).numFmt = moneyFormat;
            });
            row.getCell(weeklyCol + 2).numFmt = moneyFormat;
          }
          outline(row);
          if (supplyBand % 2 === 1) shadeRow(row, "FFF3F7FA");
          supplyBand += 1;
        }

        if (canSeeSupplyCost) {
          const supplyTotalRow = gridSheet.addRow([
            "SUPPLIES COST",
            "",
            "",
            ...supplyDayCost.flatMap((amount) => ["", money(amount)]),
            "",
            "",
            money(supplyDayCost.reduce((total, amount) => total + amount, 0))
          ]);
          supplyTotalRow.font = { bold: true };
          gridDays.forEach((_day, index) => {
            supplyTotalRow.getCell(firstDayCol + index * 2 + 1).numFmt = moneyFormat;
          });
          supplyTotalRow.getCell(weeklyCol + 2).numFmt = moneyFormat;
          shadeRow(supplyTotalRow, "FFE8EEF3");
          outline(supplyTotalRow);
        }
      }

      // This week's totals, laid out like the panel on the person's
      // Production Grid card: a colored tile per group (#1, #2, Regular,
      // Block, cut, custom types, Rejects) with its count, dollars and share,
      // and a dark green All types box. Tiles sit two columns wide under the
      // day columns and wrap to a new row when there are more than days.
      {
        const { groups } = gradeGroups(gradeRowsFor(palletTypes, employeeEntries, (id) => getResolvedPalletTypeId(palletTypes, id)));
        if (groups.length > 0) {
          const argbOf = (hex: string) => `FF${hex.slice(1).toUpperCase()}`;
          // A light tint of a tile's color for its label strip.
          const tint = (hex: string) => {
            const mix = (at: number) => Math.round(parseInt(hex.slice(at, at + 2), 16) * 0.14 + 255 * 0.86).toString(16).padStart(2, "0");
            return `FF${(mix(1) + mix(3) + mix(5)).toUpperCase()}`;
          };
          const soft = { style: "thin" as const, color: { argb: "FFE1E7EB" } };
          gridSheet.addRow([]);
          const panelTop = gridSheet.addRow([]);
          panelTop.getCell(1).value = "THIS WEEK'S TOTALS";
          panelTop.getCell(1).font = { bold: true, size: 12, color: { argb: "FF22303D" } };
          const weekRow = gridSheet.addRow([]);
          weekRow.getCell(1).value = gridDays.length
            ? `${new Date(`${gridDays[0]}T12:00:00`).toLocaleDateString("en-US", { weekday: "short", month: "numeric", day: "numeric" })} – ${new Date(`${gridDays[gridDays.length - 1]}T12:00:00`).toLocaleDateString("en-US", { weekday: "short", month: "numeric", day: "numeric" })}`
            : "";
          weekRow.getCell(1).font = { size: 9, color: { argb: "FF7A8894" } };

          const perRow = Math.max(1, gridDays.length);
          const tileRows = Math.ceil(groups.length / perRow);
          const firstTileRow = panelTop.number;
          for (let band = 0; band < tileRows; band += 1) {
            const top = band === 0 ? firstTileRow : gridSheet.addRow([]).number;
            const labelRow = gridSheet.getRow(top);
            const numberRow = band === 0 ? gridSheet.getRow(top + 1) : gridSheet.addRow([]);
            const moneyRow = gridSheet.addRow([]);
            labelRow.height = 18;
            numberRow.height = 30;
            moneyRow.height = 16;
            groups.slice(band * perRow, (band + 1) * perRow).forEach((group, index) => {
              const left = firstDayCol + index * 2;
              const right = left + 1;
              const color = group.reject ? "#B42318" : group.color;
              gridSheet.mergeCells(labelRow.number, left, labelRow.number, right);
              gridSheet.mergeCells(numberRow.number, left, numberRow.number, right);
              const label = labelRow.getCell(left);
              label.value = `●  ${group.label.toUpperCase()}`;
              label.font = { bold: true, size: 9, color: { argb: argbOf(group.color) } };
              const number = numberRow.getCell(left);
              number.value = group.reject ? -group.qty : group.qty;
              number.numFmt = "#,##0";
              number.font = { bold: true, size: 18, color: { argb: group.reject ? "FFB42318" : "FF14202A" } };
              number.alignment = { horizontal: "left", vertical: "middle", indent: 1 };
              const dollars = moneyRow.getCell(left);
              dollars.value = money(group.amount);
              dollars.numFmt = moneyFormat;
              dollars.font = { size: 9, color: { argb: group.reject ? "FFB42318" : "FF6B7A86" } };
              dollars.alignment = { horizontal: "left", indent: 1 };
              const share = moneyRow.getCell(right);
              share.value = group.share;
              share.font = { bold: true, size: 9, color: { argb: "FF8A97A2" } };
              share.alignment = { horizontal: "right" };
              label.alignment = { horizontal: "left", vertical: "middle", indent: 1 };
              for (const [row, column] of [labelRow, numberRow, moneyRow].flatMap((row) => [[row, left], [row, right]] as const)) {
                const cell = row.getCell(column);
                cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: row === labelRow ? tint(color) : "FFFFFFFF" } };
                cell.border = {
                  // A thick colored strip across the top of each tile, like
                  // the color bar on the website.
                  top: row === labelRow ? { style: "thick", color: { argb: argbOf(group.color) } } : undefined,
                  bottom: row === moneyRow ? soft : undefined,
                  left: column === left ? soft : undefined,
                  right: column === right ? soft : undefined
                };
              }
            });
          }

          // All types: the dark green box on the right, as tall as the tiles.
          const lastPanelRow = gridSheet.lastRow?.number ?? firstTileRow;
          const allLabel = gridSheet.getRow(firstTileRow).getCell(weeklyCol);
          gridSheet.mergeCells(firstTileRow, weeklyCol, firstTileRow, weeklyCol + 2);
          allLabel.value = "ALL TYPES";
          allLabel.font = { bold: true, size: 9, color: { argb: "FFBFE3C9" } };
          allLabel.alignment = { horizontal: "center", vertical: "middle" };
          gridSheet.mergeCells(firstTileRow + 1, weeklyCol, Math.max(firstTileRow + 1, lastPanelRow - 1), weeklyCol + 2);
          const allNumber = gridSheet.getRow(firstTileRow + 1).getCell(weeklyCol);
          allNumber.value = dayQtyTotals.reduce((total, quantity) => total + quantity, 0);
          allNumber.numFmt = "#,##0";
          allNumber.font = { bold: true, size: 24, color: { argb: "FFFFFFFF" } };
          allNumber.alignment = { horizontal: "center", vertical: "middle" };
          const allMoneyRow = Math.max(firstTileRow + 2, lastPanelRow);
          gridSheet.mergeCells(allMoneyRow, weeklyCol, allMoneyRow, weeklyCol + 2);
          const allMoney = gridSheet.getRow(allMoneyRow).getCell(weeklyCol);
          allMoney.value = money(dayPayTotals.reduce((total, amount) => total + amount, 0));
          allMoney.numFmt = moneyFormat;
          allMoney.font = { bold: true, size: 11, color: { argb: "FFFFFFFF" } };
          allMoney.alignment = { horizontal: "center", vertical: "middle" };
          for (let row = firstTileRow; row <= allMoneyRow; row += 1) {
            for (let column = weeklyCol; column <= weeklyCol + 2; column += 1) {
              gridSheet.getRow(row).getCell(column).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF245C38" } };
            }
          }
        }
      }

      // AMG time clock, then hours → pay → bonus → pay + bonus, same order as
      // the Pay PDF, in columns A–K under the pallets and supplies. Every cell
      // is boxed and aligned so it reads as a clean table, not loose rows.
      if (amgSheets) {
        const sheet = amgSheets[employee.id];
        const amgMissing = amgMissingNote(amgErrors?.[employee.id]);
        const clockWidth = 11;
        const thin = { style: "thin" as const, color: { argb: "FFB9C2CC" } };
        const box = (row: GridRow, from = 1, to = clockWidth) => {
          for (let column = from; column <= to; column += 1) row.getCell(column).border = { top: thin, left: thin, bottom: thin, right: thin };
        };
        const fill = (row: GridRow, argb: string, to = clockWidth) => {
          for (let column = 1; column <= to; column += 1) row.getCell(column).fill = { type: "pattern", pattern: "solid", fgColor: { argb } };
        };
        gridSheet.addRow([]);
        gridSheet.addRow([]);
        const clockTitle = gridSheet.addRow([`AMG TIME CLOCK${sheet?.jobLabel ? ` — ${sheet.jobLabel}` : ""}`]);
        clockTitle.font = { bold: true, size: 12 };
        if (sheet) {
          const clockHead = gridSheet.addRow(["Date", "Day", "Cat", "In", "Out", "Hours", "REG", "OT1", "OT2", "Unpaid", "Total"]);
          for (let column = 1; column <= clockWidth; column += 1) {
            const cell = clockHead.getCell(column);
            cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
            cell.alignment = { horizontal: "center" };
          }
          fill(clockHead, "FF22303D");
          box(clockHead);
          const usDay = (iso: string) => {
            const [year, month, day] = iso.split("-").map(Number);
            return `${month}/${day}/${year}`;
          };
          const weekday = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString("en-US", { weekday: "short" });
          const clockRow = (values: (string | number)[], shade?: string) => {
            const row = gridSheet.addRow(values);
            row.getCell(1).alignment = { horizontal: "left" };
            row.getCell(2).alignment = { horizontal: "left" };
            row.getCell(3).alignment = { horizontal: "left" };
            row.getCell(4).alignment = { horizontal: "center" };
            row.getCell(5).alignment = { horizontal: "center" };
            for (let column = 6; column <= clockWidth; column += 1) {
              row.getCell(column).numFmt = "0.00";
              row.getCell(column).alignment = { horizontal: "right" };
            }
            if (shade) {
              row.font = { bold: true };
              fill(row, shade);
            }
            box(row);
            return row;
          };
          for (const day of sheet.days) {
            if (day.absent) {
              clockRow([usDay(day.date), weekday(day.date), "Absent", "", "", 0, 0, 0, 0, 0, 0], "FFEDF0F3");
              continue;
            }
            day.segments.forEach((segment, index) => {
              clockRow([
                index === 0 ? usDay(day.date) : "",
                index === 0 ? weekday(day.date) : "",
                segment.cat, segment.start, segment.stop,
                segment.hours, segment.reg, segment.ot1, segment.ot2, segment.unpaid, segment.total
              ]);
            });
            clockRow(
              [usDay(day.date), weekday(day.date), "Day total", "", "", day.summary.hours, day.summary.reg, day.summary.ot1, day.summary.ot2, day.summary.unpaid, day.summary.total],
              "FFEDF0F3"
            );
          }
          clockRow(["", "", "WEEK TOTAL", "", "", sheet.totals.hours, sheet.totals.reg, sheet.totals.ot1, sheet.totals.ot2, sheet.totals.unpaid, sheet.totals.total], "FFE2E5E9");
        } else {
          gridSheet.addRow([amgMissing]).getCell(1).font = { italic: true, color: { argb: "FF963C28" } };
        }

        // Hours → pay → bonus → pay + bonus: the label in A, the figure in B,
        // the working in C–K (merged, so it reads as one line).
        gridSheet.addRow([]);
        const pallets = buildReport(employeeEntries, palletTypes, employeeList, locationList, settings).summary.totalPay;
        const bonus = sheet ? calculateWeeklyBonus(pallets, sheet) : null;
        const wage = sheet?.wage ?? null;
        const payLine = (label: string, value: number | { formula: string; result: number } | string, format: string | null, math: string, shade?: string) => {
          const row = gridSheet.addRow([label, value, math]);
          gridSheet.mergeCells(row.number, 3, row.number, clockWidth);
          row.getCell(1).font = { bold: true };
          row.getCell(2).font = { bold: true };
          row.getCell(2).alignment = { horizontal: "right" };
          if (format) row.getCell(2).numFmt = format;
          row.getCell(3).alignment = { horizontal: "left", indent: 1 };
          row.getCell(3).font = { color: { argb: "FF4A5561" } };
          if (shade) {
            fill(row, shade);
            row.getCell(1).font = { bold: true, size: 12 };
            row.getCell(2).font = { bold: true, size: 12 };
          }
          box(row);
          return row;
        };
        if (sheet && wage && bonus) {
          const tiers = [
            `${sheet.totals.reg.toFixed(2)} reg × ${currency(wage.rate)}`,
            sheet.totals.ot1 > 0 ? `${sheet.totals.ot1.toFixed(2)} OT × ${currency(wage.ot1Rate)}` : "",
            sheet.totals.ot2 > 0 ? `${sheet.totals.ot2.toFixed(2)} DT × ${currency(wage.ot2Rate)}` : ""
          ].filter(Boolean);
          payLine("Hours worked", sheet.totals.total, '0.00" hrs"', `Reg ${sheet.totals.reg.toFixed(2)}  ·  OT ${sheet.totals.ot1.toFixed(2)}  ·  DT ${sheet.totals.ot2.toFixed(2)}`);
          const payRow = payLine("Total gross paid", money(wage.gross), moneyFormat, tiers.join("  +  "));
          const bonusRow = payLine(
            "Bonus",
            bonus.bonus,
            moneyFormat,
            `Total gross paid ${currency(bonus.gross)}  -  Pallets ${currency(bonus.pieceRate)}` +
              (bonus.atFloor ? `  =  ${currency(bonus.difference)}, so $0` : "")
          );
          payLine(
            "TOTAL GROSS PAID + BONUS",
            { formula: `${payRow.getCell(2).address}+${bonusRow.getCell(2).address}`, result: money(wage.gross + bonus.bonus) },
            moneyFormat,
            `${currency(wage.gross)}  +  ${currency(bonus.bonus)}`,
            "FFCEEAD6"
          );
        } else {
          payLine("Hours / total gross paid / bonus", "", null, !sheet ? amgMissing : "No hourly wage on file in AMG for this week");
        }
      }
    }

    // Credited to the yard each entry was worked at, so a repairer covering a
    // second yard adds to that yard's numbers rather than their home yard's.
    const yardTotals = new Map<string, { employees: number; quantity: number; piecePay: number; totalPay: number }>();
    const yardHeads = new Map<string, Set<string>>();
    for (const entry of filteredEntries) {
      const entryReport = buildReport([entry], palletTypes, employeeList, locationList, settings);
      const current = yardTotals.get(entry.locationId) ?? { employees: 0, quantity: 0, piecePay: 0, totalPay: 0 };
      current.quantity += entryReport.summary.quantity;
      current.piecePay += entryReport.summary.piecePay;
      current.totalPay += entryReport.summary.totalPay;
      yardTotals.set(entry.locationId, current);
      const heads = yardHeads.get(entry.locationId) ?? new Set<string>();
      heads.add(entry.employeeId);
      yardHeads.set(entry.locationId, heads);
    }
    for (const [id, value] of yardTotals) {
      value.employees = yardHeads.get(id)?.size ?? 0;
    }
    addSheet(
      "Yard Totals",
      ["Yard", "Employees", "Total Pallets", "Piece Pay", "Total Pay"],
      Array.from(yardTotals.entries())
        .map(([id, value]) => [locName(id), value.employees, value.quantity, money(value.piecePay), money(value.totalPay)] as (string | number)[])
        .sort((a, b) => Number(b[2]) - Number(a[2])),
      [14, 11, 13, 11, 11]
    );

    // The count sheets backing the exported days, matched to the entries by
    // date/yard/shift and de-duplicated (several repairers share one day's
    // sheet). This is the source for the per-day photo count and the Photos tab.
    const sheetById = new Map<string, CountSheet>();
    for (const entry of filteredEntries) {
      for (const sheet of getLinkedCountSheets(countSheets, entry)) sheetById.set(sheet.id, sheet);
    }
    const exportSheets = [...sheetById.values()].sort(
      (a, b) => a.date.localeCompare(b.date) || (a.uploadTime ?? "").localeCompare(b.uploadTime ?? "")
    );

    // Count-sheet photos per day, so the daily rollup shows how many photos
    // back up each day's numbers.
    const photosByDate = new Map<string, number>();
    for (const sheet of exportSheets) {
      photosByDate.set(sheet.date, (photosByDate.get(sheet.date) ?? 0) + sheet.photos.length);
    }
    addSheet(
      "Daily Totals",
      ["Date", "Pallets", "Piece Pay", "Total Pay", "Photos"],
      report.byDay.map((row) => [row.label, row.quantity, money(row.piecePay), money(row.totalPay), photosByDate.get(row.label) ?? 0]),
      [12, 10, 11, 11, 8]
    );

    // Photos tab: one row per count-sheet photo, listed by date, with the actual
    // image embedded in the Photo column. No separate link column — the photo is
    // the content. Only if an image can't be loaded does that one cell fall back
    // to a clickable link, so a photo is never lost.
    const photoSheet = workbook.addWorksheet("Photos");
    photoSheet.columns = [{ width: 12 }, { width: 12 }, { width: 7 }, { width: 18 }, { width: 8 }, { width: 30 }];
    photoSheet.addRow(["Date", "Yard", "Shift", "Uploaded By", "Photo #", "Photo"]);
    photoSheet.getRow(1).font = { bold: true };

    const loadPhoto = async (url: string): Promise<{ dataUri: string; extension: "jpeg" | "png" | "gif" } | null> => {
      try {
        if (url.startsWith("data:")) {
          const kind = /^data:image\/(png|gif)/i.exec(url)?.[1]?.toLowerCase();
          return { dataUri: url, extension: kind === "png" ? "png" : kind === "gif" ? "gif" : "jpeg" };
        }
        const response = await fetch(absolutePhotoUrl(url));
        if (!response.ok) return null;
        const blob = await response.blob();
        const dataUri = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.onerror = reject;
          reader.readAsDataURL(blob);
        });
        const type = (blob.type || "").toLowerCase();
        return { dataUri, extension: type.includes("png") ? "png" : type.includes("gif") ? "gif" : "jpeg" };
      } catch {
        return null;
      }
    };

    let photoRowIndex = 1;
    for (const sheet of exportSheets) {
      const yard = locName(sheet.locationId);
      for (let index = 0; index < sheet.photos.length; index += 1) {
        const url = sheet.photos[index].url;
        photoRowIndex += 1;
        const row = photoSheet.addRow([sheet.date, yard, sheet.shift, sheet.uploadedBy ?? "", index + 1, ""]);
        row.height = 120;
        const image = await loadPhoto(url);
        if (image) {
          const imageId = workbook.addImage({ base64: image.dataUri, extension: image.extension });
          // Column F (0-based index 5); anchor into this row with a small inset.
          photoSheet.addImage(imageId, {
            tl: { col: 5.05, row: photoRowIndex - 1 + 0.05 },
            ext: { width: 190, height: 135 }
          });
        } else {
          // Couldn't load the image — fall back to a clickable link in the same
          // Photo cell so it's still reachable.
          const linkTarget = url.startsWith("data:") ? "" : absolutePhotoUrl(url);
          const photoCell = photoSheet.getCell(photoRowIndex, 6);
          photoCell.value = linkTarget ? { text: "Open photo", hyperlink: linkTarget } : "Embedded photo (view in app)";
          if (linkTarget) photoCell.font = { color: { argb: "FF1258A8" }, underline: true };
        }
      }
    }

    const buffer = await workbook.xlsx.writeBuffer();
    const blob = new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
    const url = URL.createObjectURL(blob);
    triggerDownload(url, `mgp-production-payroll-${today}.xlsx`);
    URL.revokeObjectURL(url);
  }

  // Current repairer + station, shown as a second row inside the app header
  // while on the Entry screen, so managers always see who they're entering for.
  const entryStationEmployee = employeeList.find((employee) => employee.id === form.employeeId) ?? selectedEmployee;
  const entryStationLabel = entryStationEmployee?.station
    ? `${t(entryStationEmployee.station === "sorter" ? "Sorter" : "Repair Line")}${entryStationEmployee.stationSpot ? ` · ${t("Spot {n}", { n: entryStationEmployee.stationSpot })}` : ""}`
    : t("No station set");

  return (
    <AuthGate>
    <LanguageProvider value={{ language, setLanguage: changeLanguage, t }}>
    <MobileKeypadProvider>
    <main className={classNames("min-h-screen pb-24 transition-colors", darkMode ? "bg-steel-900/[0.95] text-white" : "bg-steel-50/[0.88] text-steel-900")}>
      <header className={classNames("sticky top-0 z-20 border-b", darkMode ? "border-white/10 bg-steel-900" : "border-steel-100 bg-white")}>
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-3">
          <div className="flex min-w-0 items-center gap-3">
            <img src="/logo.svg" alt="Manufacturing Green Products" className="h-12 w-12 shrink-0 rounded-full sm:h-14 sm:w-14" />
            <div className="min-w-0">
              <p className="truncate text-xs font-bold uppercase tracking-wide text-workshop-700">MGP</p>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <h1 className="truncate text-lg font-black sm:text-2xl">Pallet Repair Tracking</h1>
                <a
                  href="/live-board"
                  target="_blank"
                  rel="noreferrer"
                  className="hidden shrink-0 rounded-full bg-workshop-100 px-3 py-1 text-xs font-black text-workshop-700 hover:bg-workshop-500 hover:text-white sm:inline-block"
                >
                  {t("Live Pallet Tracker →")}
                </a>
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {fleetAllowed && <YardAlertBell yards={fleetStatus.yardWatch} saved={fleetStatus.yardWatchSaved} checkedAt={fleetStatus.yardCheckedAt} darkMode={darkMode} onShowYard={showYardOnMap} />}
            {configured && profile && (
              <div className={classNames("flex overflow-hidden rounded border text-xs font-black", darkMode ? "border-white/20" : "border-steel-200")}>
                {(["en", "es"] as Language[]).map((code) => (
                  <button
                    key={code}
                    type="button"
                    onClick={() => changeLanguage(code)}
                    className={classNames(
                      "px-2.5 py-2",
                      language === code ? "bg-workshop-500 text-white" : darkMode ? "bg-white/10 text-white" : "bg-white text-steel-500"
                    )}
                  >
                    {code.toUpperCase()}
                  </button>
                ))}
              </div>
            )}
            {configured && profile && (
              <div className="hidden text-right sm:block">
                <p className="text-sm font-black leading-tight">{profile.fullName || profile.username}</p>
                <p className="text-xs font-bold uppercase tracking-wide text-workshop-700">{roleLabels[profile.role]}</p>
              </div>
            )}
            <button
              type="button"
              aria-label="Toggle dark mode"
              className={classNames("touch-target flex w-12 items-center justify-center rounded border", darkMode ? "border-white/20 bg-white/10" : "border-steel-100 bg-white")}
              onClick={() => setDarkMode((value) => !value)}
            >
              {darkMode ? <Sun size={20} /> : <Moon size={20} />}
            </button>
            {configured && profile && (
              <button
                type="button"
                aria-label="Sign out"
                title="Sign out"
                className={classNames("touch-target flex w-12 items-center justify-center rounded border", darkMode ? "border-white/20 bg-white/10" : "border-steel-100 bg-white")}
                onClick={() => signOut()}
              >
                <LogOut size={20} />
              </button>
            )}
          </div>
        </div>
        {/* Second header row (Entry screen only): who + station you're entering
            for. It lives INSIDE the sticky header, so it can never overlap it. */}
        {view === "entry" && configured && profile && (
          <div className={classNames("mx-auto flex max-w-7xl items-center gap-2.5 border-t px-4 py-2", darkMode ? "border-white/10" : "border-steel-100")}>
            <Avatar employee={entryStationEmployee} size="sm" />
            <div className="min-w-0">
              <p className="truncate text-sm font-black leading-tight">{entryStationEmployee?.name ?? t("Repairer")}</p>
              <p className={classNames("truncate text-xs font-bold leading-tight", entryStationEmployee?.station ? "text-workshop-700" : darkMode ? "text-steel-300" : "text-steel-400")}>{entryStationLabel}</p>
            </div>
          </div>
        )}
      </header>

      <div className="mx-auto grid max-w-7xl gap-4 px-4 py-4">
        <nav className={classNames("no-scrollbar flex gap-2 overflow-x-auto rounded border p-2", darkMode ? "border-white/10 bg-white/[0.08]" : "border-steel-100 bg-white/90")}>
          {allowedViews.includes("entry") && <NavButton icon={<Plus size={19} />} label={t("Entry")} active={view === "entry"} onClick={() => setView("entry")} />}
          {allowedViews.includes("count-sheets") && <NavButton icon={<Camera size={19} />} label={t("Count Sheets")} active={view === "count-sheets"} onClick={() => setView("count-sheets")} />}
          {allowedViews.includes("production-grid") && <NavButton icon={<FileSpreadsheet size={19} />} label={t("Production Grid")} active={view === "production-grid"} onClick={() => setView("production-grid")} />}
          {allowedViews.includes("dashboard") && <NavButton icon={<BarChart3 size={19} />} label={t("Dashboard")} active={view === "dashboard"} onClick={() => setView("dashboard")} />}
          {allowedViews.includes("live-yards") && <NavButton icon={<LayoutGrid size={19} />} label={t("Live Yards")} active={view === "live-yards"} onClick={() => setView("live-yards")} />}
          {fleetAllowed && <FleetNavButton active={view === "fleet"} moving={fleetMoving} darkMode={darkMode} onClick={() => setView("fleet")} />}
          {allowedViews.includes("payroll") && <NavButton icon={<FileSpreadsheet size={19} />} label={t("Payroll")} active={view === "payroll"} onClick={() => setView("payroll")} />}
          {allowedViews.includes("cloud") && <NavButton icon={<Database size={19} />} label="Cloud" active={view === "cloud"} onClick={() => setView("cloud")} />}
          {allowedViews.includes("users") && <NavButton icon={<UserRound size={19} />} label="Users" active={view === "users"} onClick={() => setView("users")} />}
          {allowedViews.includes("settings") && <NavButton icon={<ShieldCheck size={19} />} label="Admin" active={view === "settings"} onClick={() => setView("settings")} />}
        </nav>

        <section className={classNames("rounded border p-4 shadow-panel", darkMode ? "border-white/10 bg-steel-800/[0.94]" : "border-steel-100 bg-white/95")}>
          {view === "entry" && (
            <ProductionEntry
              darkMode={darkMode}
              form={form}
              saveStatus={saveStatus}
              selectedEmployee={selectedEmployee}
              employees={activeEmployees}
              entries={scopedEntries}
              locations={scopedLocationList}
              shifts={shiftList}
              palletTypes={activePalletTypes}
              calculation={currentCalculation}
              onEmployeeChange={handleEmployeeChange}
              onYardChange={handleYardChange}
              onDateChange={handleDateChange}
              onFormChange={updateForm}
              onQuantityChange={updatePhaseLineQuantity}
              supplyTypes={supplyTypes}
              onSupplyChange={updateSupplyQuantity}
              onPhaseNotesChange={updatePhaseNotes}
              onStationChange={(employeeId, patch) => updateEmployee(employeeId, patch)}
              onSave={saveEntry}
              onDeleteDay={deleteCurrentDayEntry}
              canDeleteDay={entries.some(
                (entry) =>
                  entry.date === form.date &&
                  normName(nameOfEmployeeId(entry.employeeId)) === normName(nameOfEmployeeId(form.employeeId))
              )}
              palletOrder={palletOrder}
              onPalletOrderChange={handlePalletOrderChange}
              hideYardManager={configured && profile?.role === "supervisor"}
              hidePricing={configured && profile?.role === "supervisor"}
            />
          )}
          {view === "count-sheets" && (
            <CountSheetsModule
              countSheets={scopedCountSheets}
              entries={scopedEntries}
              locations={scopedLocationList}
              shifts={shiftList}
              onCreate={createCountSheet}
              onUpdate={updateCountSheet}
              onDelete={deleteCountSheet}
            />
          )}
          {view === "production-grid" && (
            <ProductionGrid
              entries={scopedEntries}
              countSheets={scopedCountSheets}
              employees={employeeList}
              locations={scopedLocationList}
              palletTypes={palletTypes}
              supplyTypes={supplyTypes}
              // Managers can open this screen too, so supply cost is gated on
              // the role rather than on being here at all.
              showSupplyCost={canSeeSupplyCost}
              settings={settings}
              selectedWeek={selectedWeek}
              onWeekChange={setSelectedWeek}
              onSelectEmployee={setProfileEmployeeId}
              onEditEntry={setEditingEntry}
              onViewEntry={setViewingEntry}
              onDeleteEntry={deleteSavedEntry}
              onUpdateEntry={updateSavedEntry}
              onUpdateEmployee={updateEmployee}
              palletOrder={palletOrder}
              exportCsv={exportCsv}
              exportExcel={exportExcel}
              exportPdf={exportPdf}
            />
          )}
          {view === "dashboard" && <Dashboard settings={settings} darkMode={darkMode} countSheets={scopedCountSheets} entries={scopedEntries} locations={scopedLocationList} shifts={shiftList} palletTypes={palletTypes} employees={employeeList} onSelectEmployee={setProfileEmployeeId} />}
          {view === "fleet" && fleetAllowed && <FleetPage darkMode={darkMode} />}
          {view === "live-yards" && <LiveYards settings={settings} darkMode={darkMode} entries={scopedEntries} locations={scopedLocationList} palletTypes={palletTypes} employees={employeeList} onSelectEmployee={setProfileEmployeeId} />}
          {view === "payroll" && (
            <Payroll
              entries={entries}
              countSheets={countSheets}
              employees={employeeList}
              locations={locationList}
              shifts={shiftList}
              palletTypes={palletTypes}
              supplyTypes={supplyTypes}
              showSupplyCost={canSeeSupplyCost}
              settings={settings}
              exportCsv={exportCsv}
              exportExcel={exportExcel}
              exportPdf={exportPdf}
              darkMode={darkMode}
              onEditEntry={setEditingEntry}
              onViewEntry={setViewingEntry}
              onDeleteEntry={deleteSavedEntry}
              onSelectEmployee={setProfileEmployeeId}
              onUpdateEntry={updateSavedEntry}
              onUpdateEmployee={(employeeId, patch) => updateEmployee(employeeId, patch)}
            />
          )}
          {view === "cloud" && (
            <CloudBrowser
              entries={entries}
              employees={employeeList}
              locations={locationList}
              palletTypes={palletTypes}
              settings={settings}
              changeLog={changeLog}
              onViewEntry={setViewingEntry}
            />
          )}
          {view === "users" && <UsersAdmin onLogChange={(targetName, summary) => logChangeTo("user", "updated permissions", targetName, summary)} />}
          {view === "settings" && (
            <Settings
              darkMode={darkMode}
              status={adminStatus}
              activeTab={adminTab}
              setActiveTab={setAdminTab}
              palletTypes={palletTypes}
              entries={entries}
              employees={employeeList}
              locations={locationList}
              shifts={shiftList}
              settings={settings}
              onCreatePallet={createPalletType}
              onUpdatePallet={updatePalletType}
              onDeletePallet={deletePalletType}
              onFixMisdatedEntries={fixMisdatedEntries}
              onCreateEmployee={createEmployee}
              onUpdateEmployee={updateEmployee}
              onDeleteEmployee={deleteEmployee}
              onLocationsChange={setLocationList}
              onShiftsChange={setShiftList}
              onSettingsChange={setSettings}
            />
          )}
        </section>
      </div>

      {(editingEntry || viewingEntry) && (
        <EntryEditorModal
          mode={editingEntry ? "edit" : "view"}
          entry={(editingEntry ?? viewingEntry)!}
          employees={employeeList}
          locations={locationList}
          shifts={shiftList}
          palletTypes={palletTypes}
          supplyTypes={supplyTypes}
          settings={settings}
          onClose={() => {
            setEditingEntry(null);
            setViewingEntry(null);
          }}
          onSave={(entry) => {
            updateSavedEntry(entry);
            setEditingEntry(null);
          }}
        />
      )}

      {profileEmployeeId && (
        <RepairerProfileModal
          employee={employeeList.find((employee) => employee.id === profileEmployeeId)}
          entries={entries}
          employees={employeeList}
          locations={locationList}
          palletTypes={palletTypes}
          settings={settings}
          selectedWeek={selectedWeek}
          onClose={() => setProfileEmployeeId(null)}
          onEditEntry={setEditingEntry}
          onViewEntry={setViewingEntry}
        />
      )}

      <style jsx global>{`
        .field {
          width: 100%;
          border-radius: 4px;
          border: 1px solid #d7dee3;
          background: white;
          color: #18222c;
          padding: 0.75rem;
          font-weight: 700;
          outline: none;
        }

        .field:focus {
          border-color: #2d7d71;
          box-shadow: 0 0 0 3px rgba(45, 125, 113, 0.18);
        }
      `}</style>

      {toast && (
        <div className="pointer-events-none fixed bottom-7 left-1/2 z-50 -translate-x-1/2 [animation:toast-in_0.4s_cubic-bezier(0.22,1,0.36,1)]">
          <div className="flex items-center gap-2 rounded-full bg-workshop-500 px-6 py-3.5 text-base font-black text-white shadow-panel">
            <CheckCircle2 size={22} className="[animation:toast-check_0.5s_ease-out]" />
            {toast}
          </div>
        </div>
      )}
    </main>
    </MobileKeypadProvider>
    </LanguageProvider>
    </AuthGate>
  );
}

// Phase 1/2/3 tracker for the selected repairer: a task bar of the three
// phases, a side panel of their amounts, and inputs (amount, photo, bypass) for
// the phase you pick. Shown to admins and managers on the entry page.
function PhaseTracker({
  repairerName,
  phases,
  onChange,
  crew,
  activeId,
  onSelectRepairer,
  selected,
  onSelect,
  phaseCounts,
  phaseQcCounts
}: {
  repairerName: string;
  phases: EntryPhase[];
  onChange: (next: EntryPhase[]) => void;
  // Every repairer in the yard and their phase check-ins for the day. `phases`
  // is null when that person has not been entered yet (shows "No check-in").
  crew: { id: string; name: string; photoDataUrl?: string; phases: EntryPhase[] | null }[];
  activeId: string;
  onSelectRepairer: (id: string) => void;
  // Which phase the grid is editing (lifted to the parent so the grid and this
  // tracker stay in sync).
  selected: number;
  onSelect: (index: number) => void;
  // Pallets produced per phase (QC excluded) and QC-deduction counts per phase.
  phaseCounts: number[];
  phaseQcCounts: number[];
}) {
  const { t } = useT();
  const lastDone = lastPhaseDone(phases);
  // Always points at the latest phases prop. A photo upload is async (compress +
  // network), and while it runs the user can keep typing quantities. Reading this
  // ref when the upload finishes — instead of the `phases` captured in the async
  // closure — means the photo is merged into the CURRENT phases, so quantities
  // entered during the upload are preserved instead of being overwritten.
  const phasesRef = useRef(phases);
  phasesRef.current = phases;
  // Full-screen view of a phase photo so count sheets can be read.
  // Set when a phase photo could not be uploaded. The photo still shows, but an
  // embedded image is stripped before the entry is stored, so this has to be
  // said out loud rather than letting it vanish at the next refresh.
  const [photoError, setPhotoError] = useState("");
  const [zoomPhoto, setZoomPhoto] = useState<string | null>(null);
  // Rotation (degrees) applied to the zoomed photo so a sideways count sheet can
  // be turned upright; resets each time a new photo is opened.
  const [zoomRotation, setZoomRotation] = useState(0);
  // Magnification of the zoomed photo (1 = fit to screen) so small print on a
  // count sheet can be enlarged, and the pixel offset used to pan/scroll around
  // the enlarged image. Both reset each time a new photo is opened.
  const [zoomScale, setZoomScale] = useState(1);
  const [zoomOffset, setZoomOffset] = useState({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState(false);
  // Where the current drag started, so pointer moves translate into an offset.
  const panStart = useRef<{ x: number; y: number; originX: number; originY: number } | null>(null);
  // Side-by-side mode: instead of covering the whole screen, the photo docks to
  // the right half so accounting can read the count sheet and type the numbers
  // into the form at the same time. The choice sticks for the session so the
  // next photo opens the way they left it.
  const [splitView, setSplitView] = useState(false);
  // Photos that fail to render (e.g. an old HEIC saved before conversion) so we
  // can show a clear "re-upload" placeholder instead of a broken-image icon.
  const [brokenPhotos, setBrokenPhotos] = useState<string[]>([]);

  // While the photo is docked side-by-side, shrink the page so the form reflows
  // into the visible left half instead of hiding behind the panel. Only on wide
  // screens — on a phone the panel takes the full width like the full-screen view.
  useEffect(() => {
    if (!zoomPhoto || !splitView) return;
    const apply = () => {
      document.body.style.paddingRight = window.innerWidth >= 640 ? "46vw" : "";
    };
    apply();
    window.addEventListener("resize", apply);
    return () => {
      window.removeEventListener("resize", apply);
      document.body.style.paddingRight = "";
    };
  }, [zoomPhoto, splitView]);

  useEffect(() => {
    setZoomRotation(0);
    setZoomScale(1);
    setZoomOffset({ x: 0, y: 0 });
  }, [zoomPhoto]);

  // Step the magnification within [1, 5]; dropping back to 1 re-centers the image.
  function adjustZoom(delta: number) {
    setZoomScale((value) => {
      const next = Math.min(5, Math.max(1, Number((value + delta).toFixed(2))));
      if (next === 1) setZoomOffset({ x: 0, y: 0 });
      return next;
    });
  }

  // Close the full-screen viewer with the Escape key.
  useEffect(() => {
    if (!zoomPhoto) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setZoomPhoto(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [zoomPhoto]);

  // Merge a patch into the LATEST phases (via phasesRef), never a stale snapshot,
  // so an async photo upload finishing can't clobber quantities typed meanwhile.
  function updatePhase(index: number, patch: Partial<EntryPhase>) {
    onChange(phasesRef.current.map((phase, current) => (current === index ? { ...phase, ...patch } : phase)));
  }

  function readAsDataUrl(file: File): Promise<string> {
    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.readAsDataURL(file);
    });
  }

  // Add one or more photos to a phase, keeping any already there. Photos are
  // uploaded to storage and only their (small) URLs are kept on the phase, so
  // the entry JSON stays small enough for the cloud to save. If the upload
  // fails, fall back to embedding the image so the photo is never lost on screen.
  async function handlePhasePhoto(index: number, files: File[]) {
    if (!files.length) return;
    const compressed = await Promise.all(files.map((file) => compressImage(file)));
    let urls: string[] = [];
    let uploadError = "";
    try {
      const body = new FormData();
      compressed.forEach((file) => body.append("photos", file));
      body.append("scope", activeId || "phase");
      const response = await authedFetch("/api/entry-photos", { method: "POST", body });
      const result = (await response.json()) as { urls?: string[]; error?: string };
      if (Array.isArray(result.urls) && result.urls.length === compressed.length) {
        urls = result.urls;
        setPhotoError("");
      } else {
        uploadError = response.status === 401 ? "Sign-in expired — sign in again to save photos." : result.error || `Photo upload failed (${response.status}).`;
      }
    } catch (error) {
      uploadError = error instanceof Error ? error.message : "Photo upload failed.";
    }
    if (urls.length !== compressed.length) {
      // The fallback keeps the photo on screen, but an embedded image is
      // stripped before the entry is stored — so it looks saved and is not.
      // Say so rather than letting it disappear at the next refresh.
      urls = await Promise.all(compressed.map((file) => readAsDataUrl(file)));
      setPhotoError(uploadError || "Photo could not be uploaded — it will not be saved.");
    }
    // Read the current photos off the latest phases, not the stale closure, then
    // updatePhase merges into the latest phases too — so nothing typed during the
    // upload is lost.
    const existing = phasePhotos(phasesRef.current[index]);
    updatePhase(index, { photoDataUrl: undefined, photoDataUrls: [...existing, ...urls] });
  }

  function removePhasePhoto(index: number, photo: string) {
    updatePhase(index, { photoDataUrl: undefined, photoDataUrls: phasePhotos(phasesRef.current[index]).filter((item) => item !== photo) });
  }

  const active = phases[selected];
  const activePhotos = phasePhotos(active);

  return (
    <div className="grid gap-3 rounded border border-steel-100 bg-white p-3 text-steel-900 md:grid-cols-[1fr_300px]">
      <div className="grid gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-lg font-black">{repairerName}</p>
            <p className="text-xs font-bold text-steel-500">
              {lastDone > 0 ? t("Last entered: Phase {n}", { n: lastDone }) : t("No phases entered yet")}
            </p>
          </div>
          {/* Dropdown under the name to pick which phase to input. */}
          <select
            className="field max-w-[180px]"
            value={selected}
            onChange={(event) => onSelect(Number(event.target.value))}
          >
            {phases.map((_phase, index) => (
              <option key={index} value={index}>
                {t("Phase {n}", { n: index + 1 })} · {PHASE_TIMES[index]}
              </option>
            ))}
          </select>
        </div>

        {/* Task bar: tap a phase to open it. Each tab shows the pallets made in
            that phase; phases 2 and 3 also show how that compares to the phase
            before (green if same/more, red if fewer) as a productivity gauge. */}
        <div className="flex items-stretch gap-2">
          {phases.map((phase, index) => {
            const done = isPhaseDone(phase);
            const count = phaseCounts[index] ?? 0;
            const prev = phaseCounts[index - 1] ?? 0;
            const delta = count - prev;
            // Only show the comparison once there is something to compare.
            const showDelta = index > 0 && (count > 0 || prev > 0);
            return (
              <button
                key={index}
                type="button"
                onClick={() => onSelect(index)}
                className={classNames(
                  "flex flex-1 flex-col items-center justify-center gap-0.5 rounded-lg border px-2 py-2 text-sm font-black transition-colors",
                  selected === index ? "border-workshop-500 ring-2 ring-workshop-500/30" : "border-steel-100",
                  phase.bypassed ? "bg-steel-100 text-steel-500" : done ? "bg-workshop-100 text-workshop-700" : "bg-white text-steel-500"
                )}
              >
                <span className="flex items-center gap-1.5">
                  {phase.bypassed ? <X size={15} /> : done ? <CheckCircle2 size={15} /> : <span className="h-3.5 w-3.5 rounded-full border border-steel-300" />}
                  {t("Phase {n}", { n: index + 1 })}
                </span>
                <span className="text-[10px] font-bold uppercase tracking-wide text-steel-400">{PHASE_TIMES[index]}</span>
                <span className="flex items-center gap-1.5">
                  <span className="text-base text-steel-900">{phase.bypassed ? "—" : count}</span>
                  {showDelta && !phase.bypassed && (
                    <span className={classNames("rounded px-1 text-xs font-black", delta >= 0 ? "bg-workshop-100 text-workshop-700" : "bg-red-100 text-red-700")}>
                      {delta >= 0 ? `+${delta}` : delta}
                    </span>
                  )}
                </span>
              </button>
            );
          })}
        </div>

        {/* Read-out + controls for the selected phase. The pallet count comes
            straight from the quantity grid below (entered per phase). */}
        <div className="grid gap-3 rounded-lg bg-steel-50 p-3 sm:grid-cols-[1fr_auto]">
          <div className="grid gap-1">
            <p className="flex items-center gap-1.5 text-sm font-black"><FileSpreadsheet size={16} /> {t("Phase {n} pallets", { n: selected + 1 })} <span className="font-bold text-steel-500">{PHASE_TIMES[selected]}</span></p>
            <div className="flex items-baseline gap-2">
              <span className="text-2xl font-black text-steel-900">{active.bypassed ? "—" : phaseCounts[selected] ?? 0}</span>
              {!active.bypassed && (phaseQcCounts[selected] ?? 0) > 0 && (
                <span className="rounded bg-red-100 px-1.5 py-0.5 text-xs font-black text-red-700">-{phaseQcCounts[selected]} QC</span>
              )}
            </div>
          </div>
          <div className="flex items-end">
            <button
              type="button"
              onClick={() => updatePhase(selected, { bypassed: !active.bypassed })}
              className={classNames("field font-black", active.bypassed ? "bg-amber-100 text-amber-700" : "text-steel-500")}
            >
              {active.bypassed ? t("Bypassed ✓") : t("Bypass")}
            </button>
          </div>
          <div className="sm:col-span-2">
            <p className="mb-1 flex items-center gap-1.5 text-sm font-black">
              <Camera size={15} /> {t("Phase {n} photos", { n: selected + 1 })}
              {activePhotos.length > 0 && <span className="font-bold text-steel-500">({activePhotos.length})</span>}
            </p>
            {activePhotos.length > 0 && (
              <div className="mb-3 flex flex-wrap gap-2">
                {activePhotos.map((photo, photoIndex) => {
                  const broken = brokenPhotos.includes(photo);
                  return (
                  <div key={photoIndex} className="relative shrink-0">
                    {broken ? (
                      <div className="flex h-16 w-24 flex-col items-center justify-center rounded bg-amber-50 px-1 text-center text-[10px] font-black leading-tight text-amber-700 ring-1 ring-amber-200">
                        {t("Can't preview — remove & re-add")}
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setZoomPhoto(photo)}
                        className="group relative block rounded ring-1 ring-steel-200 transition-transform hover:scale-105"
                        title={t("Tap to enlarge")}
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={photo}
                          alt={`Phase ${selected + 1} photo ${photoIndex + 1}`}
                          className="h-16 w-16 rounded object-cover"
                          onError={() => setBrokenPhotos((current) => (current.includes(photo) ? current : [...current, photo]))}
                        />
                        <span className="absolute inset-0 flex items-center justify-center rounded bg-black/0 text-transparent transition-colors group-hover:bg-black/40 group-hover:text-white">
                          <Maximize2 size={18} />
                        </span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => removePhasePhoto(selected, photo)}
                      aria-label="Remove photo"
                      className="absolute -right-1.5 -top-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-red-700 text-white shadow ring-2 ring-white"
                    >
                      <X size={13} />
                    </button>
                  </div>
                  );
                })}
              </div>
            )}
            <DropZone
              onFiles={(dropped) => handlePhasePhoto(selected, dropped)}
              label={activePhotos.length > 0 ? t("Add more photos") : t("Drag & drop or tap to add phase photos")}
            />
            {photoError && (
              <p className="mt-2 rounded border border-red-200 bg-red-50 p-2 text-sm font-black text-red-700">{photoError}</p>
            )}
          </div>
        </div>
      </div>

      {/* Side panel: who has reached each phase. A repairer appears under a
          phase only once they have completed every phase before it. The list
          scrolls on its own so every name shows, and the most-completed phase
          sits at the top. */}
      <div className="grid max-h-[80vh] content-start gap-3 overflow-y-auto rounded-lg bg-steel-900 p-3 text-white">
        <p className="sticky top-0 -mx-3 -mt-3 bg-steel-900 px-3 pb-2 pt-3 text-xs font-black uppercase tracking-wide text-steel-100">{t("Phase check-ins")}</p>
        {(() => {
          // A phase counts as complete only once it has a photo (a bypassed
          // phase needs no photo, so it's complete too). Classify each repairer:
          //   completed  -> Phase 3 (the last, end-of-day phase) is complete
          //   incomplete -> started, but Phase 3 still needs a photo
          //   not started -> nothing entered at all
          const phaseComplete = (phase: EntryPhase | undefined) => phasePhotos(phase).length > 0 || Boolean(phase?.bypassed);
          const phaseActive = (phase: EntryPhase | undefined) =>
            (phase?.amount ?? 0) > 0 || Boolean(phase?.bypassed) || phasePhotos(phase).length > 0;
          const hasActivity = (member: typeof crew[number]) => (member.phases ?? []).some((phase) => phaseActive(phase ?? undefined));
          // Phase 3 is the last phase of the shift, so completing it means the
          // repairer is done for the day — even if Phases 1 and 2 were never
          // entered. Finishing only an earlier phase does NOT count as done.
          const dayComplete = (member: typeof crew[number]) => phaseComplete(member.phases?.[PHASE_COUNT - 1] ?? undefined);
          const byLastName = (a: typeof crew[number], b: typeof crew[number]) => compareByLastName(a.name, b.name);

          const completed = crew.filter((m) => hasActivity(m) && dayComplete(m)).sort(byLastName);
          const incomplete = crew.filter((m) => hasActivity(m) && !dayComplete(m)).sort(byLastName);
          const notStarted = crew.filter((m) => !hasActivity(m)).sort(byLastName);

          const groups = [
            { key: "completed", label: t("Completed"), members: completed, dim: false,
              icon: <CheckCircle2 size={14} className="shrink-0 text-safety-400" /> },
            { key: "incomplete", label: t("Incomplete"), members: incomplete, dim: false,
              icon: <span className="h-3.5 w-3.5 shrink-0 rounded-full bg-amber-400" /> },
            { key: "not-started", label: t("Not started"), members: notStarted, dim: true,
              icon: <span className="h-3.5 w-3.5 shrink-0 rounded-full border border-steel-500" /> }
          ];

          return groups.map((group) => (
            <div key={group.key} className="grid gap-1">
              <div className="flex items-center justify-between">
                <span className={classNames("text-sm font-black", group.dim && "text-steel-400")}>{group.label}</span>
                {group.members.length > 0 && (
                  <span className="text-xs font-bold text-steel-400">{group.members.length}</span>
                )}
              </div>
              {group.members.length === 0 ? (
                <p className="rounded bg-white/5 px-3 py-1.5 text-xs font-bold text-steel-400">{t("None")}</p>
              ) : (
                group.members.map((member) => {
                  // Which phases are done (photo/bypassed) vs still incomplete.
                  const donePhases = phases
                    .map((_p, i) => (phaseComplete(member.phases?.[i] ?? undefined) ? i + 1 : null))
                    .filter((n): n is number => n !== null);
                  const pendingPhases = phases
                    .map((_p, i) => (!phaseComplete(member.phases?.[i] ?? undefined) ? i + 1 : null))
                    .filter((n): n is number => n !== null);
                  return (
                  <button
                    key={member.id}
                    type="button"
                    onClick={() => onSelectRepairer(member.id)}
                    className={classNames(
                      "flex items-center justify-between gap-2 rounded px-3 py-1.5 text-left transition-colors",
                      member.id === activeId ? "bg-white/15 ring-1 ring-workshop-400" : "bg-white/5 hover:bg-white/10"
                    )}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      {member.photoDataUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={member.photoDataUrl} alt="" className="h-6 w-6 shrink-0 rounded object-cover" />
                      ) : (
                        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded bg-white/20 text-[10px] font-black">
                          {member.name.split(" ").map((part) => part[0]).join("").slice(0, 2).toUpperCase()}
                        </span>
                      )}
                      <span className={classNames("min-w-0 truncate text-sm font-black", group.dim && "text-steel-300")}>{member.name}</span>
                    </span>
                    {group.key === "completed" && donePhases.length > 0 ? (
                      <span className="flex shrink-0 items-center gap-1">
                        {donePhases.map((n) => (
                          <span key={n} className="rounded bg-safety-400/20 px-1.5 py-0.5 text-[10px] font-black text-safety-300">P{n}</span>
                        ))}
                      </span>
                    ) : group.key === "incomplete" && pendingPhases.length > 0 ? (
                      <span className="flex shrink-0 items-center gap-1">
                        {pendingPhases.map((n) => (
                          <span key={n} className="rounded bg-amber-400/20 px-1.5 py-0.5 text-[10px] font-black text-amber-300">P{n}</span>
                        ))}
                      </span>
                    ) : (
                      group.icon
                    )}
                  </button>
                  );
                })
              )}
            </div>
          ));
        })()}
      </div>

      {/* Photo viewer so count sheets can be read up close. Two modes:
          - Full screen: covers everything; click the backdrop or press Escape to close.
          - Side by side: docks to the right half so the count sheet stays open
            while the numbers get typed into the form on the left. */}
      {zoomPhoto && (() => {
        const photoUrl = zoomPhoto;
        const toolbarButtons = (
          <>
            <button
              type="button"
              onClick={() => setSplitView((value) => !value)}
              aria-label={splitView ? t("Full screen") : t("Side by side")}
              title={splitView ? t("Full screen") : t("Side by side")}
              className="flex h-11 w-11 items-center justify-center rounded-full bg-white/15 text-white backdrop-blur transition-colors hover:bg-white/30"
            >
              {splitView ? <Maximize2 size={20} /> : <Columns2 size={20} />}
            </button>
            <button
              type="button"
              onClick={() => adjustZoom(-0.5)}
              disabled={zoomScale <= 1}
              aria-label={t("Zoom out")}
              title={t("Zoom out")}
              className="flex h-11 w-11 items-center justify-center rounded-full bg-white/15 text-white backdrop-blur transition-colors hover:bg-white/30 disabled:opacity-40"
            >
              <ZoomOut size={20} />
            </button>
            <button
              type="button"
              onClick={() => adjustZoom(0.5)}
              disabled={zoomScale >= 5}
              aria-label={t("Zoom in")}
              title={t("Zoom in")}
              className="flex h-11 w-11 items-center justify-center rounded-full bg-white/15 text-white backdrop-blur transition-colors hover:bg-white/30 disabled:opacity-40"
            >
              <ZoomIn size={20} />
            </button>
            <button
              type="button"
              onClick={() => setZoomRotation((value) => value - 90)}
              aria-label={t("Rotate left")}
              title={t("Rotate left")}
              className="flex h-11 w-11 items-center justify-center rounded-full bg-white/15 text-white backdrop-blur transition-colors hover:bg-white/30"
            >
              <RotateCcw size={20} />
            </button>
            <button
              type="button"
              onClick={() => setZoomRotation((value) => value + 90)}
              aria-label={t("Rotate right")}
              title={t("Rotate right")}
              className="flex h-11 w-11 items-center justify-center rounded-full bg-white/15 text-white backdrop-blur transition-colors hover:bg-white/30"
            >
              <RotateCw size={20} />
            </button>
            <button
              type="button"
              onClick={() => openImageInNewTab(photoUrl, zoomRotation)}
              aria-label={t("Open in new tab")}
              title={t("Open in new tab")}
              className="flex h-11 w-11 items-center justify-center rounded-full bg-white/15 text-white backdrop-blur transition-colors hover:bg-white/30"
            >
              <ExternalLink size={20} />
            </button>
            <button
              type="button"
              onClick={() => downloadPhoto(photoUrl, zoomRotation, `count-sheet-${Date.now()}.jpg`)}
              aria-label={t("Download")}
              title={t("Download")}
              className="flex h-11 w-11 items-center justify-center rounded-full bg-white/15 text-white backdrop-blur transition-colors hover:bg-white/30"
            >
              <Download size={20} />
            </button>
            <button
              type="button"
              onClick={() => setZoomPhoto(null)}
              aria-label={t("Close (Esc)")}
              title={t("Close (Esc)")}
              className="flex h-11 w-11 items-center justify-center rounded-full bg-white/15 text-white backdrop-blur transition-colors hover:bg-white/30"
            >
              <X size={22} />
            </button>
          </>
        );
        const photoImg = (
          /* eslint-disable-next-line @next/next/no-img-element */
          <img
            src={photoUrl}
            alt="Phase photo"
            draggable={false}
            style={{
              transform: `translate(${zoomOffset.x}px, ${zoomOffset.y}px) rotate(${zoomRotation}deg) scale(${zoomScale})`,
              cursor: zoomScale > 1 ? (isPanning ? "grabbing" : "grab") : "auto",
              touchAction: "none"
            }}
            className={classNames(
              "max-h-full max-w-full rounded-lg object-contain shadow-2xl",
              isPanning ? "" : "transition-transform"
            )}
            onClick={(event) => event.stopPropagation()}
            onPointerDown={(event) => {
              if (zoomScale <= 1) return;
              event.preventDefault();
              event.currentTarget.setPointerCapture(event.pointerId);
              panStart.current = { x: event.clientX, y: event.clientY, originX: zoomOffset.x, originY: zoomOffset.y };
              setIsPanning(true);
            }}
            onPointerMove={(event) => {
              if (!panStart.current) return;
              setZoomOffset({
                x: panStart.current.originX + (event.clientX - panStart.current.x),
                y: panStart.current.originY + (event.clientY - panStart.current.y)
              });
            }}
            onPointerUp={() => {
              panStart.current = null;
              setIsPanning(false);
            }}
            onPointerCancel={() => {
              panStart.current = null;
              setIsPanning(false);
            }}
          />
        );
        return splitView ? (
          <div
            className="fixed inset-y-0 right-0 z-50 flex w-full flex-col border-l border-white/10 bg-black/95 shadow-2xl sm:w-[46vw] [animation:board-rise_0.2s_ease-out]"
            role="dialog"
          >
            <div className="flex flex-wrap items-center justify-end gap-2 border-b border-white/10 px-3 py-2">{toolbarButtons}</div>
            <div className="relative flex flex-1 items-center justify-center overflow-hidden p-3">{photoImg}</div>
          </div>
        ) : (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4 [animation:board-rise_0.2s_ease-out]"
            onClick={() => setZoomPhoto(null)}
            role="dialog"
            aria-modal="true"
          >
            {/* Toolbar: side-by-side, zoom, rotate, download, close. */}
            <div className="absolute right-3 top-3 z-10 flex flex-wrap items-center justify-end gap-2" onClick={(event) => event.stopPropagation()}>{toolbarButtons}</div>
            {photoImg}
          </div>
        );
      })()}
    </div>
  );
}

function ProductionEntry({
  darkMode,
  form,
  saveStatus,
  selectedEmployee,
  employees,
  entries,
  locations,
  shifts,
  palletTypes,
  calculation,
  onEmployeeChange,
  onYardChange,
  onDateChange,
  onFormChange,
  onQuantityChange,
  supplyTypes,
  onSupplyChange,
  onPhaseNotesChange,
  onStationChange,
  onSave,
  onDeleteDay,
  canDeleteDay,
  palletOrder,
  onPalletOrderChange,
  hideYardManager,
  hidePricing
}: {
  darkMode: boolean;
  form: EntryForm;
  saveStatus: string;
  selectedEmployee?: Employee;
  employees: Employee[];
  entries: DailyEntry[];
  locations: Location[];
  shifts: Shift[];
  palletTypes: PalletType[];
  calculation: ReturnType<typeof calculateEntry>;
  onEmployeeChange: (employeeId: string) => void;
  onYardChange: (locationId: string) => void;
  onDateChange: (date: string) => void;
  onFormChange: <T extends keyof EntryForm>(key: T, value: EntryForm[T]) => void;
  onQuantityChange: (phaseIndex: number, palletTypeId: string, quantity: number, parts?: number[]) => void;
  // Consumables logged against the whole day rather than a phase.
  supplyTypes: SupplyType[];
  onSupplyChange: (supplyTypeId: string, quantity: number) => void;
  // Updates the note for a single phase (kept per repairer per phase).
  onPhaseNotesChange: (phaseIndex: number, value: string) => void;
  // Updates a repairer's station assignment (persisted on the roster).
  onStationChange: (employeeId: string, patch: Partial<Employee>) => void;
  onSave: () => void | Promise<void>;
  // Deletes the selected repairer's saved entry for the shown day (with
  // confirm), clearing the form so the correct numbers can be re-entered.
  onDeleteDay: () => void | Promise<void>;
  // Whether that repairer actually has a saved entry on the shown day.
  canDeleteDay: boolean;
  // This account's preferred pallet-row order (drag the handle to change it).
  palletOrder: string[];
  onPalletOrderChange: (ids: string[]) => void;
  // When a Manager is signed in, the Yard Manager picker is hidden entirely.
  hideYardManager?: boolean;
  // Managers don't need pay figures: hide the Rate/Total Earned columns so the
  // pallet table fits a phone screen without scrolling sideways.
  hidePricing?: boolean;
}) {
  const { t } = useT();
  // The repairer the station dropdowns read from must be the exact one they
  // write to (form.employeeId) — not the fallback selectedEmployee, which can
  // differ — otherwise the choice never sticks.
  const stationEmployee = employees.find((employee) => employee.id === form.employeeId) ?? selectedEmployee;
  // Alphabetical by last name, so the dropdown and the phase list below read in
  // the same order as the Production Grid.
  // This yard's own crew, for the top of the picker.
  const yardRepairers = employees
    .filter((employee) => employee.locationId === form.locationId && employee.role !== "supervisor")
    .sort((a, b) => compareByLastName(a.name, b.name));
  // Everyone else, so a repairer covering another yard for a day can be picked
  // without moving them off their home yard in Admin. The entry records the
  // yard selected here, which is what the grid and yard totals count.
  const visitingRepairers = employees
    .filter((employee) => employee.locationId !== form.locationId && employee.role !== "supervisor" && employee.active)
    .sort((a, b) => compareByLastName(a.name, b.name));
  const yardManagers = employees
    .filter((employee) => employee.locationId === form.locationId && employee.role === "supervisor")
    .sort((a, b) => compareByLastName(a.name, b.name));
  // The yard's pallets in this account's preferred order: rows the user has
  // arranged come first in their saved sequence, anything new lands at the
  // bottom in default order until it's dragged somewhere.
  const yardPallets = palletsForYard(palletTypes, form.locationId);
  const orderRank = new Map(palletOrder.map((id, index) => [id, index]));
  const savedSortedPallets = [...yardPallets].sort(
    (a, b) => (orderRank.get(a.id) ?? Number.MAX_SAFE_INTEGER) - (orderRank.get(b.id) ?? Number.MAX_SAFE_INTEGER)
  );

  // Drag-to-reorder. While a row is being dragged, `draftOrder` holds the
  // in-progress arrangement (committed on release); the dragged row follows
  // the pointer via a per-frame loop so the drag stays at 60fps, and the rows
  // making way for it glide via the FLIP animation below. All bookkeeping uses
  // LAYOUT positions (offsetTop), never mid-animation screen rectangles —
  // measuring rows while they're still gliding is what made the list twitch
  // on background refreshes.
  const [dragPalletId, setDragPalletId] = useState<string | null>(null);
  const [draftOrder, setDraftOrder] = useState<string[] | null>(null);
  const draftOrderRef = useRef<string[] | null>(null);
  const rowRefs = useRef(new Map<string, HTMLTableRowElement>());
  const rowTops = useRef(new Map<string, number>());
  const dragState = useRef<{ palletId: string; pointerY: number; grabOffset: number; raf: number } | null>(null);

  const displayedPallets = draftOrder
    ? (draftOrder.map((id) => savedSortedPallets.find((pallet) => pallet.id === id)).filter(Boolean) as PalletType[])
    : savedSortedPallets;

  // Where a row sits in the layout right now, in viewport coordinates, with
  // any in-flight transform (drag pin or FLIP glide) removed.
  function rowLayoutTop(row: HTMLTableRowElement) {
    const transform = window.getComputedStyle(row).transform;
    const translateY = transform && transform !== "none" ? new DOMMatrixReadOnly(transform).m42 : 0;
    return row.getBoundingClientRect().top - translateY;
  }

  // FLIP: whenever the row order changes, every non-dragged row animates from
  // where it was to where it now sits instead of teleporting. offsetTop is a
  // pure layout measure — scrolling and running animations can't contaminate
  // it, so idle re-renders (background refreshes, typing) never re-animate.
  useLayoutEffect(() => {
    const previous = rowTops.current;
    const next = new Map<string, number>();
    for (const pallet of displayedPallets) {
      const row = rowRefs.current.get(pallet.id);
      if (!row) continue;
      const top = row.offsetTop;
      next.set(pallet.id, top);
      const before = previous.get(pallet.id);
      if (before !== undefined && before !== top && pallet.id !== dragPalletId) {
        row.animate(
          [{ transform: `translateY(${before - top}px)` }, { transform: "translateY(0)" }],
          { duration: 220, easing: "cubic-bezier(0.2, 0, 0, 1)" }
        );
      }
    }
    rowTops.current = next;
    // Keep the dragged row pinned under the finger/cursor even though its slot
    // in the table just moved.
    if (dragPalletId && dragState.current) {
      const row = rowRefs.current.get(dragPalletId);
      if (row) {
        row.style.transform = `translateY(${dragState.current.pointerY - dragState.current.grabOffset - rowLayoutTop(row)}px)`;
      }
    }
  });

  // One frame of the drag: nudge the page when the pointer is near the top or
  // bottom edge (so long lists can be dragged without pre-scrolling), keep the
  // dragged row under the pointer, and reorder when it crosses a neighbour's
  // layout midpoint.
  function dragFrame() {
    const state = dragState.current;
    if (!state) return;
    const row = rowRefs.current.get(state.palletId);
    const order = draftOrderRef.current;
    if (row && order) {
      const edge = 90;
      if (state.pointerY < edge) {
        window.scrollBy(0, -Math.ceil(((edge - state.pointerY) / edge) * 14));
      } else if (state.pointerY > window.innerHeight - edge) {
        window.scrollBy(0, Math.ceil(((state.pointerY - (window.innerHeight - edge)) / edge) * 14));
      }
      row.style.transform = `translateY(${state.pointerY - state.grabOffset - rowLayoutTop(row)}px)`;

      const fromIndex = order.indexOf(state.palletId);
      let toIndex = fromIndex;
      for (let index = 0; index < order.length; index++) {
        if (order[index] === state.palletId) continue;
        const other = rowRefs.current.get(order[index]);
        if (!other) continue;
        const middle = rowLayoutTop(other) + other.offsetHeight / 2;
        if (index < fromIndex && state.pointerY < middle) {
          toIndex = Math.min(toIndex, index);
        } else if (index > fromIndex && state.pointerY > middle) {
          toIndex = Math.max(toIndex, index);
        }
      }
      if (toIndex !== fromIndex) {
        const next = [...order];
        next.splice(fromIndex, 1);
        next.splice(toIndex, 0, state.palletId);
        draftOrderRef.current = next;
        setDraftOrder(next);
      }
    }
    state.raf = window.requestAnimationFrame(dragFrame);
  }

  function startPalletDrag(event: React.PointerEvent<HTMLButtonElement>, palletId: string) {
    const row = rowRefs.current.get(palletId);
    if (!row || dragState.current) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    const order = displayedPallets.map((pallet) => pallet.id);
    draftOrderRef.current = order;
    dragState.current = {
      palletId,
      pointerY: event.clientY,
      grabOffset: event.clientY - row.getBoundingClientRect().top,
      raf: window.requestAnimationFrame(dragFrame)
    };
    setDragPalletId(palletId);
    setDraftOrder(order);
  }

  function movePalletDrag(event: React.PointerEvent<HTMLButtonElement>, palletId: string) {
    if (dragState.current?.palletId === palletId) dragState.current.pointerY = event.clientY;
  }

  function endPalletDrag(palletId: string) {
    const state = dragState.current;
    if (state?.palletId !== palletId) return;
    window.cancelAnimationFrame(state.raf);
    const row = rowRefs.current.get(palletId);
    if (row) {
      // Settle the dragged row into its slot with the same glide the others use.
      const offset = extractTranslateY(row);
      row.style.transform = "";
      if (offset !== 0) {
        row.animate([{ transform: `translateY(${offset}px)` }, { transform: "translateY(0)" }], {
          duration: 200,
          easing: "cubic-bezier(0.2, 0, 0, 1)"
        });
      }
    }
    const order = draftOrderRef.current;
    if (order) {
      // Save this yard's arrangement without losing the saved order of pallets
      // that belong to other yards — those keep their relative sequence.
      const draftSet = new Set(order);
      onPalletOrderChange([...order, ...palletOrder.filter((id) => !draftSet.has(id))]);
    }
    dragState.current = null;
    draftOrderRef.current = null;
    setDragPalletId(null);
    setDraftOrder(null);
  }

  // A drag must never survive the component unmounting mid-gesture.
  useEffect(
    () => () => {
      if (dragState.current) window.cancelAnimationFrame(dragState.current.raf);
    },
    []
  );
  // Manager view drops the price columns and uses compact cells so the table
  // fits a phone screen with no sideways scroll.
  const cellPad = hidePricing ? "p-2" : "p-3";

  // Supplies are keyed by id on the entry but rendered in list order, so the
  // rows stay put as counts change. A supply with no line is simply zero.
  const activeSupplyTypes = supplyTypes.filter((supply) => supply.active);
  const supplyQuantities = new Map((form.supplies ?? []).map((line) => [line.supplyTypeId, line.quantity]));
  const supplyTotal = activeSupplyTypes.reduce((total, supply) => total + (supplyQuantities.get(supply.id) ?? 0), 0);

  // Each repairer's phase check-ins for the selected day + yard. Saved entries
  // are the source of truth; the repairer being edited reflects the live form.
  const savedPhasesByEmployee = new Map<string, EntryPhase[]>();
  entries
    .filter((entry) => entry.date === form.date && entry.locationId === form.locationId)
    .forEach((entry) => {
      if (entry.phases?.length) savedPhasesByEmployee.set(entry.employeeId, normalizePhases(entry.phases));
    });
  const activePhases = normalizePhases(form.phases);
  const crew = yardRepairers.map((employee) => ({
    id: employee.id,
    name: employee.name,
    photoDataUrl: employee.photoDataUrl,
    phases: employee.id === form.employeeId ? activePhases : savedPhasesByEmployee.get(employee.id) ?? null
  }));

  // Which phase the quantity grid is currently editing. Each phase keeps its
  // own quantities; switching phases shows that phase's numbers (0 if fresh).
  const [selectedPhase, setSelectedPhase] = useState(0);
  // Save button feedback so it's obvious the save happened: the button shows a
  // spinner while saving, then a green "Saved" tick for a moment.
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved">("idle");
  const savedTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(savedTimer.current), []);
  async function handleSaveClick() {
    if (saveState === "saving") return;
    setSaveState("saving");
    try {
      await onSave();
      setSaveState("saved");
      window.clearTimeout(savedTimer.current);
      savedTimer.current = window.setTimeout(() => setSaveState("idle"), 2500);
    } catch {
      setSaveState("idle");
    }
  }
  // Pallets produced per phase (QC deductions excluded) for the productivity
  // figures shown on each phase tab.
  const phaseCounts = activePhases.map((phase) => phasePalletCount(phase, palletTypes));
  const phaseQcCounts = activePhases.map((phase) => phaseQcCount(phase, palletTypes));
  const phaseLines = activePhases[selectedPhase]?.lines ?? [];

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Avatar employee={selectedEmployee} size="lg" />
          <div>
            <h2 className="text-2xl font-black">{t("Daily Production Grid")}</h2>
            <p className={classNames("text-sm", darkMode ? "text-steel-100" : "text-steel-500")}>{t(saveStatus)}</p>
          </div>
        </div>
        {/* Managers don't see pay figures — just the pallet count. */}
        <div className={classNames("grid grid-cols-2 gap-2", hidePricing ? "sm:grid-cols-1" : "sm:grid-cols-4")}>
          <Metric label={t("Pallets")} value={wholeNumber(calculation.quantity)} />
          {!hidePricing && <Metric label="Piece Pay" value={currency(calculation.pieceEarnings)} />}
          {!hidePricing && <Metric label="Make-up" value={currency(calculation.additionalOwed)} />}
          {!hidePricing && <Metric label="Total" value={currency(calculation.totalPay)} />}
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-4">
        <Label title={t("Date")} icon={<CalendarDays size={17} />}>
          <CalendarField
            single
            value={{ mode: "day", start: form.date, end: form.date }}
            onChange={(selection) => onDateChange(selection.start)}
          />
        </Label>
        <Label title={t("Yard")} icon={<MapPin size={17} />}>
          <select className="field" value={form.locationId} onChange={(event) => onYardChange(event.target.value)}>
            {locations.filter((location) => location.active).map((location) => (
              <option key={location.id} value={location.id}>
                {location.name}
              </option>
            ))}
          </select>
        </Label>
        {!hideYardManager && (
          <Label title={t("Yard Manager")} icon={<ShieldCheck size={17} />}>
            <select className="field" value={form.yardManagerId ?? ""} onChange={(event) => onFormChange("yardManagerId", event.target.value)}>
              <option value="">{t("— No manager —")}</option>
              {yardManagers.map((employee) => (
                <option key={employee.id} value={employee.id}>
                  {employee.name}
                </option>
              ))}
            </select>
          </Label>
        )}
        <Label title={t("Repairer")} icon={<UserRound size={17} />}>
          <select className="field" value={form.employeeId} onChange={(event) => onEmployeeChange(event.target.value)}>
            {yardRepairers.length === 0 && visitingRepairers.length === 0 && <option value="">{t("No repairers in this yard")}</option>}
            {yardRepairers.map((employee) => (
              <option key={employee.id} value={employee.id}>
                {employee.name}
              </option>
            ))}
            {visitingRepairers.length > 0 && (
              <optgroup label={t("Other yards")}>
                {visitingRepairers.map((employee) => (
                  <option key={employee.id} value={employee.id}>
                    {employee.name} ({locations.find((location) => location.id === employee.locationId)?.name ?? employee.locationId})
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        </Label>
        {/* Station assignment for the selected repairer. Saved on the repairer,
            so it stays until changed. */}
        <Label title={t("Station")} icon={<MapPin size={17} />}>
          <select
            className="field"
            value={stationEmployee?.station ?? ""}
            disabled={!stationEmployee}
            onChange={(event) => stationEmployee && onStationChange(stationEmployee.id, { station: (event.target.value || undefined) as Employee["station"] })}
          >
            <option value="">{t("— None —")}</option>
            <option value="sorter">{t("Sorter")}</option>
            <option value="repair">{t("Repair Line")}</option>
          </select>
        </Label>
        <Label title={t("Spot")} icon={<UserRound size={17} />}>
          <select
            className="field"
            value={stationEmployee?.stationSpot ?? ""}
            disabled={!stationEmployee?.station}
            onChange={(event) => stationEmployee && onStationChange(stationEmployee.id, { stationSpot: event.target.value ? Number(event.target.value) : undefined })}
          >
            <option value="">{t("— None —")}</option>
            {[1, 2, 3, 4, 5].map((spot) => (
              <option key={spot} value={spot}>
                {t("Spot {n}", { n: spot })}
              </option>
            ))}
          </select>
        </Label>
      </div>

      <PhaseTracker
        repairerName={selectedEmployee?.name ?? "Repairer"}
        phases={activePhases}
        onChange={(next) => onFormChange("phases", next)}
        crew={crew}
        activeId={form.employeeId}
        onSelectRepairer={onEmployeeChange}
        selected={selectedPhase}
        onSelect={setSelectedPhase}
        phaseCounts={phaseCounts}
        phaseQcCounts={phaseQcCounts}
      />

      {SHOW_TIME_FIELDS && (
      <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-5">
        <Label title="Shift" icon={<Clock size={17} />}>
          <select className="field" value={form.shift} onChange={(event) => onFormChange("shift", event.target.value as Shift)}>
            {shifts.map((shift) => (
              <option key={shift} value={shift}>
                {shift}
              </option>
            ))}
          </select>
        </Label>
        <Label title="Clock In" icon={<Clock size={17} />}>
          <select className="field" value={form.clockIn} onChange={(event) => onFormChange("clockIn", event.target.value)}>
            {timeOptions.map((time) => (
              <option key={time} value={time}>
                {time}
              </option>
            ))}
          </select>
        </Label>
        <Label title="Clock Out" icon={<Clock size={17} />}>
          <select className="field" value={form.clockOut} onChange={(event) => onFormChange("clockOut", event.target.value)}>
            {timeOptions.map((time) => (
              <option key={time} value={time}>
                {time}
              </option>
            ))}
          </select>
        </Label>
        <Label title="Hours" icon={<Clock size={17} />}>
          <input className="field" inputMode="decimal" type="number" min="0" step="0.25" value={form.manualHours} onChange={(event) => onFormChange("manualHours", Number(event.target.value))} />
        </Label>
        <Label title="Break / Lunch" icon={<Clock size={17} />}>
          <select className="field" value={form.breakProfile} onChange={(event) => onFormChange("breakProfile", event.target.value as BreakProfile)}>
            <option value="standard">15 paid break + 30 unpaid lunch</option>
            <option value="paidLunch">Paid 30-minute lunch</option>
            <option value="noLunch">No lunch deduction</option>
          </select>
        </Label>
      </div>
      )}

      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-black text-steel-900">
          {t("Phase {n} quantities", { n: selectedPhase + 1 })} <span className="font-bold text-workshop-700">{PHASE_TIMES[selectedPhase]}</span>
          <span className="ml-1 font-bold text-steel-500">{t("— enter this phase's pallets, then switch phases above")}</span>
        </p>
        <span className="rounded bg-workshop-100 px-2.5 py-1 text-xs font-black text-workshop-700">{t("{n} pallets", { n: phaseCounts[selectedPhase] })}</span>
      </div>

      <div className="overflow-hidden rounded border border-steel-100 bg-white text-steel-900">
        <div className="overflow-x-auto">
          <table className={classNames("w-full text-left text-sm", hidePricing ? "table-fixed" : "min-w-[760px]")}>
            <thead className="bg-steel-900 text-white">
              <tr>
                {/* Drag-handle column. */}
                <th className="w-10 p-2" aria-label={t("Reorder")} />
                {!hidePricing && <th className="p-3">{t("Category")}</th>}
                <th className={cellPad}>{t("Pallet Description")}</th>
                {!hidePricing && <th className="p-3">{t("Rate")}</th>}
                <th className={classNames(cellPad, hidePricing && "w-[190px]")}>{t("Quantity")}</th>
                {!hidePricing && <th className="p-3">{t("Total Earned")}</th>}
              </tr>
            </thead>
            <tbody>
              {displayedPallets.map((pallet) => {
                const line = phaseLines.find((item) => item.palletTypeId === pallet.id);
                const quantity = line?.quantity ?? 0;
                const earned = quantity * pallet.rate;

                return (
                  <tr
                    key={pallet.id}
                    ref={(element) => {
                      if (element) rowRefs.current.set(pallet.id, element);
                      else rowRefs.current.delete(pallet.id);
                    }}
                    className={classNames(
                      "border-t border-steel-100",
                      dragPalletId === pallet.id
                        ? "relative z-10 bg-white shadow-xl ring-2 ring-workshop-500/60"
                        : "even:bg-steel-50"
                    )}
                  >
                    {/* Hold this handle and drag the row anywhere in the list.
                        The order saves to this account automatically. */}
                    <td className="w-10 p-1 text-center align-middle">
                      <button
                        type="button"
                        aria-label={t("Drag to reorder")}
                        title={t("Drag to reorder")}
                        className={classNames(
                          "inline-flex h-10 w-8 items-center justify-center rounded text-steel-400 transition-colors hover:bg-steel-100 hover:text-steel-700",
                          dragPalletId === pallet.id ? "cursor-grabbing text-workshop-700" : "cursor-grab"
                        )}
                        style={{ touchAction: "none" }}
                        onPointerDown={(event) => startPalletDrag(event, pallet.id)}
                        onPointerMove={(event) => movePalletDrag(event, pallet.id)}
                        onPointerUp={() => endPalletDrag(pallet.id)}
                        onPointerCancel={() => endPalletDrag(pallet.id)}
                      >
                        <AlignJustify size={18} />
                      </button>
                    </td>
                    {!hidePricing && <td className={classNames(cellPad, "font-black")}>{pallet.category}</td>}
                    <td className={classNames(cellPad, hidePricing && "break-words")}>
                      {hidePricing ? (
                        <>
                          <span className="block text-steel-500">{pallet.code}</span>
                          <span className="block font-black">{pallet.description}</span>
                        </>
                      ) : (
                        <>
                          <span className="block font-black">{pallet.code}</span>
                          <span className="text-steel-500">{pallet.description}</span>
                        </>
                      )}
                    </td>
                    {!hidePricing && (
                      <td className={classNames("p-3 font-black", pallet.rate < 0 ? "text-red-700" : "text-workshop-700")}>{currency(pallet.rate)}</td>
                    )}
                    <td className={cellPad}>
                      {line?.parts && line.parts.length > 1 ? (
                        // Two boxes: the formula on the left and the sum on the
                        // right. The formula box stays one line when it fits and
                        // wraps to more lines only when it can't — so the whole
                        // equation is always visible without horizontal scrolling.
                        <div className="flex items-center gap-1.5">
                          <QuantityInput
                            mode="parts"
                            multiline
                            className="min-w-0 flex-1 resize-none overflow-hidden rounded border border-steel-200 bg-white px-2 py-2 text-center text-sm font-black leading-snug text-steel-900 outline-none focus:border-workshop-500"
                            value={quantity}
                            parts={line.parts}
                            onCommit={(sum, parts) => onQuantityChange(selectedPhase, pallet.id, sum, parts)}
                          />
                          <span className="shrink-0 text-lg font-black text-steel-400">=</span>
                          <input
                            readOnly
                            className="w-20 shrink-0 rounded border border-steel-200 bg-steel-50 px-1 py-2.5 text-center font-black text-steel-900 outline-none"
                            value={quantity}
                          />
                        </div>
                      ) : (
                        // Default box: a normal small box aligned right. Type the
                        // numbers here (use the keypad's + to add several together)
                        // and the row splits into the formula + sum boxes above.
                        <div className="flex justify-end">
                          <QuantityInput
                            className="w-20 rounded border border-steel-200 bg-white px-1 py-2.5 text-center font-black text-steel-900 outline-none focus:border-workshop-500"
                            value={quantity}
                            parts={line?.parts}
                            onCommit={(sum, parts) => onQuantityChange(selectedPhase, pallet.id, sum, parts)}
                          />
                        </div>
                      )}
                    </td>
                    {!hidePricing && (
                      <td className={classNames("p-3 text-lg font-black", earned < 0 ? "text-red-700" : "text-steel-900")}>{currency(earned)}</td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Supplies: a day total, not a phase total. The table above changes when
          you switch phases and this one does not, so it sits below a heavier
          divider with the day spelled out — otherwise the same blades get
          logged again in Phase 2. */}
      <div className="mt-1 border-t-2 border-dashed border-steel-200 pt-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <p className="text-sm font-black text-steel-900">
            {t("Supplies used today")}
            <span className="ml-1 font-bold text-steel-500">
              {t("— for the whole day, not per phase")}
            </span>
          </p>
          <span className="rounded bg-workshop-100 px-2.5 py-1 text-xs font-black text-workshop-700">
            {t("{n} items", { n: supplyTotal })}
          </span>
        </div>

        <div className="mt-2 overflow-hidden rounded border border-steel-100 bg-white text-steel-900">
          <table className="w-full table-fixed text-left text-sm">
            <thead className="bg-steel-900 text-white">
              <tr>
                <th className="p-2">{t("Supply")}</th>
                <th className="w-[190px] p-2">{t("Quantity")}</th>
              </tr>
            </thead>
            <tbody>
              {activeSupplyTypes.map((supply) => {
                const quantity = supplyQuantities.get(supply.id) ?? 0;
                return (
                  <tr key={supply.id} className="border-t border-steel-100">
                    <td className="p-2">
                      <span className="block font-black">{t(supply.name)}</span>
                      <span className="block text-xs font-bold text-steel-500">{t("per {unit}", { unit: t(supply.unit) })}</span>
                    </td>
                    <td className="p-2">
                      <div className="flex justify-end">
                        <QuantityInput
                          className="w-20 rounded border border-steel-200 bg-white px-1 py-2.5 text-center font-black text-steel-900 outline-none focus:border-workshop-500"
                          value={quantity}
                          onCommit={(sum) => onSupplyChange(supply.id, sum)}
                        />
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-xs font-bold text-steel-500">
          {t("Leave a supply blank if none were used — it counts as zero.")}
        </p>
      </div>

      {/* Pay-rate breakdown is hidden from managers. */}
      {!hidePricing && (
        <div className={classNames("grid gap-2 rounded border p-3 text-sm", darkMode ? "border-white/10 bg-white/[0.08]" : "border-steel-100 bg-steel-50")}>
          <div className="flex justify-between">
            <span>Hourly equivalent</span>
            <strong>{currency(calculation.hourlyEquivalent)}/hr</strong>
          </div>
          <div className="flex justify-between">
            <span>Minimum required</span>
            <strong>{currency(calculation.minimumWageRequired)}</strong>
          </div>
          <div className="flex justify-between">
            <span>Daily overtime</span>
            <strong>{calculation.overtimeHours.toFixed(2)} hrs</strong>
          </div>
        </div>
      )}

      {/* Notes are kept per repairer per phase — the box shows and edits the
          note for the phase selected above, so switching phases or repairers
          shows that phase's own note instead of one shared note for everyone. */}
      <Label title={t("Notes — Phase {n}", { n: selectedPhase + 1 })} icon={<FileSpreadsheet size={17} />}>
        <textarea
          className="field min-h-20 resize-none"
          value={activePhases[selectedPhase]?.notes ?? ""}
          onChange={(event) => onPhaseNotesChange(selectedPhase, event.target.value)}
          placeholder={t("Supervisor notes, trailer, customer, or repair issues")}
        />
      </Label>

      {/* Wrong numbers saved? Delete this repairer's day (with confirm) and the
          form clears so the correct entry can go straight in. The deletion
          syncs to the grid, payroll, exports, and every other device. */}
      {canDeleteDay && (
        <div className="flex justify-end">
          <button
            type="button"
            className="touch-target flex items-center gap-2 rounded border-2 border-red-600 bg-white px-4 py-2 font-black text-red-700 transition-colors hover:bg-red-600 hover:text-white"
            onClick={() => void onDeleteDay()}
          >
            <Trash2 size={18} />
            {t("Delete this day's entry")}
          </button>
        </div>
      )}

      <button
        type="button"
        disabled={saveState === "saving"}
        aria-live="polite"
        className={classNames(
          "touch-target flex items-center justify-center gap-2 rounded px-4 py-3 text-lg font-black text-white shadow-panel transition-colors",
          saveState === "saved" ? "bg-[#1f7a4d]" : "bg-workshop-500",
          saveState === "saving" && "opacity-80"
        )}
        onClick={handleSaveClick}
      >
        {saveState === "saving" ? (
          <>
            <Loader2 size={22} className="animate-spin" />
            {t("Saving…")}
          </>
        ) : saveState === "saved" ? (
          <>
            <CheckCircle2 size={22} />
            {t("Saved!")}
          </>
        ) : (
          <>
            <Save size={22} />
            {t("Save Daily Grid")}
          </>
        )}
      </button>
    </div>
  );
}

function CountSheetsModule({
  countSheets,
  entries,
  locations,
  shifts,
  onCreate,
  onUpdate,
  onDelete
}: {
  countSheets: CountSheet[];
  entries: DailyEntry[];
  locations: Location[];
  shifts: Shift[];
  onCreate: (input: { date: string; locationId: string; shift: Shift; uploadedBy: string; notes: string; files: File[] }) => Promise<string>;
  onUpdate: (id: string, patch: Partial<CountSheet>) => void | Promise<void>;
  onDelete: (id: string) => void | Promise<void>;
}) {
  const [roleMode, setRoleMode] = useState<"counter" | "admin">("counter");
  const [date, setDate] = useState(today);
  const [locationId, setLocationId] = useState(locations[0]?.id ?? "fontana");
  const [shift, setShift] = useState<Shift>(shifts[0] ?? "AM");
  const [uploadedBy, setUploadedBy] = useState("Counter");
  const [notes, setNotes] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const filePreviews = useMemo(() => files.map((file) => ({ file, url: URL.createObjectURL(file) })), [files]);
  useEffect(() => () => filePreviews.forEach((preview) => URL.revokeObjectURL(preview.url)), [filePreviews]);
  const [statusMessage, setStatusMessage] = useState("Ready for count sheet photos.");
  const [isSaving, setIsSaving] = useState(false);
  const [selectedSheetId, setSelectedSheetId] = useState<string | null>(null);
  const [selectedPhotoIndex, setSelectedPhotoIndex] = useState(0);
  const [search, setSearch] = useState("");
  const [dateFilter, setDateFilter] = useState<DateSelection>({ mode: "day", start: "", end: "" });
  const [locationFilter, setLocationFilter] = useState("all");
  const [shiftFilter, setShiftFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState<"All" | CountSheetStatus>("All");
  const [uploadedByFilter, setUploadedByFilter] = useState("");
  const [sortMode, setSortMode] = useState<"newest" | "oldest" | "date-asc" | "date-desc">("newest");

  const filteredSheets = countSheets
    .filter((sheet) => {
      const location = locations.find((item) => item.id === sheet.locationId)?.name ?? sheet.locationId;
      const query = search.toLowerCase();
      if (dateFilter.start) {
        if (dateFilter.mode === "day" && sheet.date !== dateFilter.start) return false;
        if (dateFilter.mode === "week" && getWeekKey(sheet.date) !== getWeekKey(dateFilter.start)) return false;
        if (dateFilter.mode === "range" && (sheet.date < dateFilter.start || sheet.date > dateFilter.end)) return false;
      }
      if (locationFilter !== "all" && sheet.locationId !== locationFilter) return false;
      if (shiftFilter !== "all" && sheet.shift !== shiftFilter) return false;
      if (statusFilter !== "All" && sheet.status !== statusFilter) return false;
      if (uploadedByFilter && !sheet.uploadedBy.toLowerCase().includes(uploadedByFilter.toLowerCase())) return false;
      return `${sheet.date} ${location} ${sheet.shift} ${sheet.uploadedBy} ${sheet.notes ?? ""}`.toLowerCase().includes(query);
    })
    .sort((a, b) => {
      if (sortMode === "oldest") return a.uploadTime.localeCompare(b.uploadTime);
      if (sortMode === "date-asc") return a.date.localeCompare(b.date);
      if (sortMode === "date-desc") return b.date.localeCompare(a.date);
      return b.uploadTime.localeCompare(a.uploadTime);
    });

  const galleryStats = {
    total: filteredSheets.length,
    photos: filteredSheets.reduce((total, sheet) => total + sheet.photos.length, 0),
    pending: filteredSheets.filter((sheet) => sheet.status === "Pending").length,
    approved: filteredSheets.filter((sheet) => sheet.status === "Approved").length,
    rejected: filteredSheets.filter((sheet) => sheet.status === "Rejected").length
  };

  const selectedSheet = countSheets.find((sheet) => sheet.id === selectedSheetId) ?? null;
  const linkedEntries = selectedSheet ? getLinkedEntries(entries, selectedSheet) : [];

  function handleFiles(selected: FileList | File[] | null) {
    if (!selected) return;
    setFiles((current) => [...current, ...Array.from(selected).filter((file) => file.type.startsWith("image/"))]);
  }

  async function saveCountSheet() {
    if (files.length === 0) {
      setStatusMessage("Add at least one count sheet photo before saving.");
      return;
    }

    setIsSaving(true);
    // Snapshot what we're saving. The photo input and notes stay editable during
    // the (multi-second) upload, so afterward clear ONLY what we sent — a photo
    // added or notes typed mid-upload are kept instead of being wiped.
    const filesToSave = files;
    const notesToSave = notes;
    const message = await onCreate({ date, locationId, shift, uploadedBy, notes: notesToSave, files: filesToSave });
    setStatusMessage(message);
    setFiles((current) => current.filter((file) => !filesToSave.includes(file)));
    setNotes((current) => (current === notesToSave ? "" : current));
    setIsSaving(false);
  }

  async function updateStatus(sheet: CountSheet, nextStatus: CountSheetStatus) {
    const now = new Date().toISOString();
    await Promise.resolve(
      onUpdate(sheet.id, {
        status: nextStatus,
        approvedBy: nextStatus === "Approved" ? "Admin" : undefined,
        approvedAt: nextStatus === "Approved" ? now : undefined,
        rejectedBy: nextStatus === "Rejected" ? "Admin" : undefined,
        rejectedAt: nextStatus === "Rejected" ? now : undefined
      })
    );
    setStatusMessage(`Count sheet marked ${nextStatus.toLowerCase()}.`);
  }

  function clearFilters() {
    setSearch("");
    setDateFilter({ mode: "day", start: "", end: "" });
    setLocationFilter("all");
    setShiftFilter("all");
    setStatusFilter("All");
    setUploadedByFilter("");
    setSortMode("newest");
  }

  return (
    <div className="grid gap-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-2xl font-black">Count Sheets</h2>
          <p className="text-sm text-steel-500">Upload yard photos and link count documentation by date, location, and shift.</p>
        </div>
        <div className="grid grid-cols-2 gap-2 rounded border border-steel-100 bg-steel-50 p-1">
          <button type="button" className={classNames("touch-target rounded px-4 font-black", roleMode === "counter" ? "bg-workshop-500 text-white" : "text-steel-700")} onClick={() => setRoleMode("counter")}>
            Counter
          </button>
          <button type="button" className={classNames("touch-target rounded px-4 font-black", roleMode === "admin" ? "bg-steel-900 text-white" : "text-steel-700")} onClick={() => setRoleMode("admin")}>
            Admin
          </button>
        </div>
      </div>

      <SaveNotice message={statusMessage} error="" />

      <div className="grid gap-4 lg:grid-cols-[420px_1fr]">
        <div className="grid gap-4 rounded border border-steel-100 bg-white p-4 text-steel-900">
          <div>
            <h3 className="text-xl font-black">Upload Photos</h3>
            <p className="text-sm text-steel-500">Counter mode keeps rates, payroll, and dollar amounts hidden.</p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Label title="Date" icon={<CalendarDays size={17} />}>
              <CalendarField
                single
                value={{ mode: "day", start: date, end: date }}
                onChange={(selection) => setDate(selection.start)}
              />
            </Label>
            <Label title="Shift" icon={<Clock size={17} />}>
              <select className="field" value={shift} onChange={(event) => setShift(event.target.value as Shift)}>
                {shifts.map((item) => (
                  <option key={item} value={item}>{item}</option>
                ))}
              </select>
            </Label>
          </div>
          <Label title="Location" icon={<MapPin size={17} />}>
            <select className="field" value={locationId} onChange={(event) => setLocationId(event.target.value)}>
              {locations.filter((location) => location.active).map((location) => (
                <option key={location.id} value={location.id}>{location.name}</option>
              ))}
            </select>
          </Label>
          <Label title="Uploaded By" icon={<UserRound size={17} />}>
            <input className="field" value={uploadedBy} onChange={(event) => setUploadedBy(event.target.value)} placeholder="Counter name or station" />
          </Label>
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="touch-target flex cursor-pointer items-center justify-center gap-2 rounded bg-workshop-500 px-4 py-3 text-lg font-black text-white">
              <Camera size={22} />
              Camera
              <input className="hidden" type="file" accept="image/*" capture="environment" multiple onChange={(event) => handleFiles(event.target.files)} />
            </label>
            <label className="touch-target flex cursor-pointer items-center justify-center gap-2 rounded bg-steel-900 px-4 py-3 text-lg font-black text-white">
              <ImagePlus size={22} />
              Photos
              <input className="hidden" type="file" accept="image/*" multiple onChange={(event) => handleFiles(event.target.files)} />
            </label>
          </div>
          <DropZone onFiles={handleFiles} label="Drag & drop count sheet photos here" />
          {files.length > 0 && (
            <div className="rounded border border-steel-100 bg-steel-50 p-3">
              <div className="mb-2 flex items-center justify-between gap-2">
                <strong>{files.length} photo{files.length === 1 ? "" : "s"} ready</strong>
                <button type="button" className="rounded bg-steel-200 px-3 py-1 text-sm font-black" onClick={() => setFiles([])}>Clear</button>
              </div>
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                {filePreviews.map(({ file, url }, index) => (
                  <div key={`${file.name}-${index}`} className="relative overflow-hidden rounded border border-steel-100 bg-white">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={url} alt={file.name} className="h-24 w-full object-cover" />
                    <button
                      type="button"
                      aria-label={`Remove ${file.name}`}
                      className="absolute right-1 top-1 flex h-6 w-6 items-center justify-center rounded-full bg-steel-900/80 text-white"
                      onClick={() => setFiles((current) => current.filter((_, position) => position !== index))}
                    >
                      <X size={14} />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
          <Label title="Notes" icon={<FileSpreadsheet size={17} />}>
            <textarea className="field min-h-24 resize-none" value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="Line, table screen, trailer, or count notes" />
          </Label>
          <button type="button" disabled={isSaving} className="touch-target flex items-center justify-center gap-2 rounded bg-safety-400 px-4 py-3 text-lg font-black text-steel-900 disabled:bg-steel-300" onClick={saveCountSheet}>
            <Save size={22} />
            {isSaving ? "Saving..." : "Save Count Sheet"}
          </button>
        </div>

        <div className="grid gap-4">
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
            <Metric label="Total Count Sheets" value={wholeNumber(galleryStats.total)} />
            <Metric label="Photos Uploaded" value={wholeNumber(galleryStats.photos)} />
            <Metric label="Pending Review" value={wholeNumber(galleryStats.pending)} />
            <Metric label="Approved" value={wholeNumber(galleryStats.approved)} />
            <Metric label="Rejected" value={wholeNumber(galleryStats.rejected)} />
          </div>

          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
            <Label title="Search" icon={<Search size={17} />}>
              <input className="field" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search photos" />
            </Label>
            <Label title="Date" icon={<CalendarDays size={17} />}>
              <CalendarField allowClear value={dateFilter} onChange={setDateFilter} />
            </Label>
            <Label title="Location" icon={<MapPin size={17} />}>
              <select className="field" value={locationFilter} onChange={(event) => setLocationFilter(event.target.value)}>
                <option value="all">All Locations</option>
                {locations.map((location) => (
                  <option key={location.id} value={location.id}>{location.name}</option>
                ))}
              </select>
            </Label>
            <Label title="Shift" icon={<Clock size={17} />}>
              <select className="field" value={shiftFilter} onChange={(event) => setShiftFilter(event.target.value)}>
                <option value="all">All Shifts</option>
                {shifts.map((item) => (
                  <option key={item} value={item}>{item}</option>
                ))}
              </select>
            </Label>
            <Label title="Status" icon={<Filter size={17} />}>
              <select className="field" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value as "All" | CountSheetStatus)}>
                <option value="All">All Statuses</option>
                <option value="Pending">Pending</option>
                <option value="Approved">Approved</option>
                <option value="Rejected">Rejected</option>
              </select>
            </Label>
            <Label title="Uploaded By" icon={<UserRound size={17} />}>
              <input className="field" value={uploadedByFilter} onChange={(event) => setUploadedByFilter(event.target.value)} placeholder="Counter name" />
            </Label>
            <Label title="Sort" icon={<Filter size={17} />}>
              <select className="field" value={sortMode} onChange={(event) => setSortMode(event.target.value as "newest" | "oldest" | "date-asc" | "date-desc")}>
                <option value="newest">Newest First</option>
                <option value="oldest">Oldest First</option>
                <option value="date-asc">Date Ascending</option>
                <option value="date-desc">Date Descending</option>
              </select>
            </Label>
            <button type="button" className="touch-target flex items-center justify-center gap-2 rounded bg-steel-900 px-4 py-2 font-black text-white xl:self-end" onClick={clearFilters}>
              <X size={18} />
              Clear Filters
            </button>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {filteredSheets.map((sheet) => {
              const location = locations.find((item) => item.id === sheet.locationId)?.name ?? sheet.locationId;
              const matchingEntries = getLinkedEntries(entries, sheet);
              return (
                <div key={sheet.id} className="overflow-hidden rounded border border-steel-100 bg-white text-steel-900">
                  <button type="button" className="block w-full text-left" onClick={() => {
                    setSelectedSheetId(sheet.id);
                    setSelectedPhotoIndex(0);
                  }}>
                    <div className="aspect-[4/3] bg-steel-100">
                      {sheet.photos[0] ? (
                        <img className="h-full w-full object-cover" src={sheet.photos[0].url} alt={`${sheet.date} ${location} count sheet`} />
                      ) : (
                        <div className="flex h-full items-center justify-center font-black text-steel-500">No Photo</div>
                      )}
                    </div>
                    <div className="grid gap-1 p-3">
                      <div className="flex items-center justify-between gap-2">
                        <strong>{sheet.date}</strong>
                        <StatusBadge status={sheet.status} />
                      </div>
                      <p className="text-sm text-steel-500">{location} · {sheet.shift}</p>
                      <p className="text-sm font-bold">{sheet.photos.length} photo{sheet.photos.length === 1 ? "" : "s"} · {matchingEntries.length} linked entries</p>
                    </div>
                  </button>
                  {roleMode === "admin" && (
                    <div className="grid grid-cols-3 gap-2 border-t border-steel-100 p-2">
                      <button type="button" className="rounded bg-workshop-500 px-2 py-2 text-xs font-black text-white" onClick={() => updateStatus(sheet, "Approved")}>Approve</button>
                      <button type="button" className="rounded bg-red-700 px-2 py-2 text-xs font-black text-white" onClick={() => updateStatus(sheet, "Rejected")}>Reject</button>
                      <button type="button" className="rounded bg-red-700 px-2 py-2 text-xs font-black text-white" onClick={() => onDelete(sheet.id)}>Delete</button>
                    </div>
                  )}
                </div>
              );
            })}
            {filteredSheets.length === 0 && (
              <div className="rounded border border-steel-100 bg-white p-5 text-center font-bold text-steel-500 sm:col-span-2 xl:col-span-3">No count sheets found.</div>
            )}
          </div>
        </div>
      </div>

      {selectedSheet && (
        <CountSheetViewer
          sheets={[selectedSheet]}
          photoIndex={selectedPhotoIndex}
          setPhotoIndex={setSelectedPhotoIndex}
          locations={locations}
          linkedEntries={linkedEntries}
          roleMode={roleMode}
          onClose={() => setSelectedSheetId(null)}
          onUpdate={onUpdate}
        />
      )}
    </div>
  );
}

function CountSheetViewer({
  sheets,
  photoIndex,
  setPhotoIndex,
  locations,
  linkedEntries,
  roleMode,
  onClose,
  onUpdate
}: {
  sheets: CountSheet[];
  photoIndex: number;
  setPhotoIndex: (index: number) => void;
  locations: Location[];
  linkedEntries: DailyEntry[];
  roleMode: "counter" | "admin";
  onClose: () => void;
  onUpdate: (id: string, patch: Partial<CountSheet>) => void | Promise<void>;
}) {
  const allPhotos = sheets.flatMap((sheet) => sheet.photos.map((photo) => ({ photo, sheet })));
  const selected = allPhotos[photoIndex] ?? allPhotos[0];
  const fallbackSheet = selected?.sheet ?? sheets[0];
  if (!fallbackSheet) return null;
  const sheet = fallbackSheet;
  const photo = selected?.photo;
  const [comments, setComments] = useState(sheet?.comments ?? "");
  const [zoom, setZoom] = useState(1);
  const location = locations.find((item) => item.id === sheet.locationId)?.name ?? sheet.locationId;

  useEffect(() => {
    setComments(sheet?.comments ?? "");
    setZoom(1);
  }, [sheet?.id, photoIndex]);

  return (
    <Modal title="Count Sheet Viewer" onClose={onClose}>
      <div className="grid gap-4">
        <div className="grid gap-2 sm:grid-cols-4 xl:grid-cols-6">
          <Metric label="Date" value={sheet.date} />
          <Metric label="Location" value={location} />
          <Metric label="Shift" value={sheet.shift} />
          <Metric label="Uploaded By" value={sheet.uploadedBy} />
          <Metric label="Status" value={sheet.status} />
          <Metric label="Photos" value={`${photoIndex + 1} / ${Math.max(1, allPhotos.length)}`} />
        </div>
        <div className="rounded border border-steel-100 bg-steel-50 p-3 text-sm text-steel-900">
          <strong className="block">Notes</strong>
          <span>{sheet.notes || "No notes"}</span>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="touch-target rounded bg-steel-900 px-4 py-2 font-black text-white" onClick={() => setPhotoIndex(Math.max(0, photoIndex - 1))}>Previous</button>
          <button type="button" className="touch-target rounded bg-steel-900 px-4 py-2 font-black text-white" onClick={() => setPhotoIndex(Math.min(allPhotos.length - 1, photoIndex + 1))}>Next</button>
          <button type="button" className="touch-target rounded bg-steel-100 px-4 py-2 font-black text-steel-900" onClick={() => setZoom((value) => Math.max(0.5, Number((value - 0.25).toFixed(2))))}>Zoom Out</button>
          <button type="button" className="touch-target rounded bg-steel-100 px-4 py-2 font-black text-steel-900" onClick={() => setZoom((value) => Math.min(3, Number((value + 0.25).toFixed(2))))}>Zoom In</button>
          {photo && (
            <button type="button" className="touch-target flex items-center gap-2 rounded bg-steel-100 px-4 py-2 font-black text-steel-900" onClick={() => openImageInNewTab(photo.url)}>
              <ExternalLink size={18} />
              Open in new tab
            </button>
          )}
          {photo && (
            <a className="touch-target flex items-center gap-2 rounded bg-workshop-500 px-4 py-2 font-black text-white" href={photo.url} download={photo.fileName}>
              <Download size={18} />
              Download
            </a>
          )}
        </div>
        <div className="overflow-auto rounded border border-steel-100 bg-steel-900 p-2">
          {photo ? (
            <img className="mx-auto max-h-[72vh] max-w-none rounded bg-white" src={photo.url} alt={photo.fileName} style={{ transform: `scale(${zoom})`, transformOrigin: "top center" }} />
          ) : (
            <div className="p-8 text-center font-black text-white">No photos</div>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {allPhotos.map((item, index) => (
            <button key={`${item.sheet.id}-${item.photo.id}`} type="button" className={classNames("h-16 w-16 overflow-hidden rounded border-2", index === photoIndex ? "border-safety-400" : "border-transparent")} onClick={() => setPhotoIndex(index)}>
              <img className="h-full w-full object-cover" src={item.photo.url} alt={item.photo.fileName} />
            </button>
          ))}
        </div>
        <div className="rounded border border-steel-100 bg-steel-50 p-3 text-sm text-steel-900">
          <strong className="block">Linked Production Entries</strong>
          <span>{linkedEntries.length} saved production entr{linkedEntries.length === 1 ? "y" : "ies"} match this date, location, and shift.</span>
        </div>
        {roleMode === "admin" && (
          <div className="grid gap-3">
            <Label title="Admin Comments" icon={<FileSpreadsheet size={17} />}>
              <textarea className="field min-h-24 resize-none" value={comments} onChange={(event) => setComments(event.target.value)} />
            </Label>
            <div className="flex flex-wrap gap-2">
              <button type="button" className="touch-target rounded bg-workshop-500 px-4 py-2 font-black text-white" onClick={() => onUpdate(sheet.id, { comments, status: "Approved", approvedBy: "Admin", approvedAt: new Date().toISOString() })}>Approve</button>
              <button type="button" className="touch-target rounded bg-red-700 px-4 py-2 font-black text-white" onClick={() => onUpdate(sheet.id, { comments, status: "Rejected", rejectedBy: "Admin", rejectedAt: new Date().toISOString() })}>Reject</button>
              <button type="button" className="touch-target rounded bg-steel-900 px-4 py-2 font-black text-white" onClick={() => onUpdate(sheet.id, { comments })}>Save Comments</button>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}

// Admin-only live view that breaks production down by yard. Each yard is its
// own card listing the repairers working there and how many pallets they've
// made (QC deductions already subtracted), ranked high to low. Toggle a single
// yard to see just that crew, or "All Yards" to see all three side by side.
// Entries refresh on the app's normal live poll, so this updates on its own.
function LiveYards({
  settings,
  darkMode,
  entries,
  locations,
  palletTypes,
  employees,
  onSelectEmployee
}: {
  settings: PayrollSettings;
  darkMode: boolean;
  entries: DailyEntry[];
  locations: Location[];
  palletTypes: PalletType[];
  employees: Employee[];
  onSelectEmployee: (employeeId: string) => void;
}) {
  const { t } = useT();
  type Period = "today" | "week" | "all" | "custom";
  const [period, setPeriod] = useState<Period>("today");
  const [yardFilter, setYardFilter] = useState<string>("all");
  // "Custom": any day or date range, picked on the same calendar as the
  // Dashboard. Starts as this week so the view isn't empty when opened.
  const [customFrom, setCustomFrom] = useState(() => getWeekKey(today));
  const [customTo, setCustomTo] = useState(today);

  const currentWeek = getWeekKey(today);
  const filteredEntries = useMemo(
    () =>
      entries.filter((entry) => {
        if (period === "today") return entry.date === today;
        if (period === "week") return getWeekKey(entry.date) === currentWeek;
        if (period === "custom") return (!customFrom || entry.date >= customFrom) && (!customTo || entry.date <= customTo);
        return true;
      }),
    [entries, period, currentWeek, customFrom, customTo]
  );
  const shortDate = (key: string) =>
    key ? new Date(`${key}T12:00:00`).toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" }) : "";
  const customLabel = !customFrom ? t("All Time") : customFrom === customTo ? shortDate(customFrom) : `${shortDate(customFrom)} – ${shortDate(customTo || today)}`;

  const report = useMemo(
    () => buildReport(filteredEntries, palletTypes, employees, locations, settings),
    [filteredEntries, palletTypes, employees, locations, settings]
  );

  // People grouped by their yard. buildReport already returns rows sorted by
  // pallet count (desc) and only for employees who logged production, so each
  // yard's list comes out ranked without another sort.
  const yardGroups = useMemo(() => {
    const byYard = new Map<string, { employee: Employee; quantity: number }[]>();
    for (const row of report.byEmployee) {
      const locationId = row.employee.locationId ?? "unassigned";
      const list = byYard.get(locationId) ?? [];
      list.push({ employee: row.employee as Employee, quantity: row.quantity });
      byYard.set(locationId, list);
    }
    return byYard;
  }, [report]);

  const visibleLocations = locations.filter((location) => yardFilter === "all" || location.id === yardFilter);
  const grandTotal = report.byEmployee.reduce((sum, row) => sum + row.quantity, 0);
  const periodLabel = period === "today" ? t("Today") : period === "week" ? t("This Week") : period === "custom" ? customLabel : t("All Time");
  const singleYard = yardFilter !== "all";

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-2xl font-black">{t("Live Yards")}</h2>
            <span className="flex items-center gap-1.5 rounded-full bg-workshop-100 px-2.5 py-1 text-xs font-black uppercase tracking-wide text-workshop-700">
              <span className="h-2 w-2 animate-pulse rounded-full bg-workshop-500" />
              {t("Live")}
            </span>
          </div>
          <p className={classNames("mt-0.5 text-sm", darkMode ? "text-steel-100" : "text-steel-500")}>
            {t("Per-yard production · {period} · {total} pallets", { period: periodLabel, total: wholeNumber(grandTotal) })}
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
        {period === "custom" && (
          <CalendarField
            align="right"
            value={{ mode: customFrom && customTo && customFrom !== customTo ? "range" : "day", start: customFrom, end: customTo || customFrom }}
            onChange={(selection) => {
              setCustomFrom(selection.start);
              setCustomTo(selection.mode === "day" ? selection.start : selection.end);
            }}
          />
        )}
        <div className={classNames("flex overflow-hidden rounded border text-sm font-black", darkMode ? "border-white/20" : "border-steel-200")}>
          {(["today", "week", "all", "custom"] as Period[]).map((value) => (
            <button
              key={value}
              type="button"
              onClick={() => setPeriod(value)}
              className={classNames(
                "px-3 py-2",
                period === value ? "bg-workshop-500 text-white" : darkMode ? "bg-white/10 text-white" : "bg-white text-steel-600"
              )}
            >
              {value === "today" ? t("Today") : value === "week" ? t("This Week") : value === "custom" ? t("Custom") : t("All Time")}
            </button>
          ))}
        </div>
        </div>
      </div>

      <div className="no-scrollbar flex gap-2 overflow-x-auto">
        <YardToggle active={yardFilter === "all"} darkMode={darkMode} onClick={() => setYardFilter("all")}>{t("All Yards")}</YardToggle>
        {locations.map((location) => (
          <YardToggle key={location.id} active={yardFilter === location.id} darkMode={darkMode} onClick={() => setYardFilter(location.id)}>
            {location.name}
          </YardToggle>
        ))}
      </div>

      <div className={classNames("grid gap-4", singleYard ? "" : "md:grid-cols-2 xl:grid-cols-3")}>
        {visibleLocations.map((location) => (
          <LiveYardCard
            key={location.id}
            name={location.name}
            people={yardGroups.get(location.id) ?? []}
            darkMode={darkMode}
            dense={!singleYard}
            onSelectEmployee={onSelectEmployee}
          />
        ))}
      </div>
    </div>
  );
}

function YardToggle({ active, darkMode, onClick, children }: { active: boolean; darkMode: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={classNames(
        "shrink-0 rounded-full px-4 py-2 text-sm font-black transition-colors",
        active ? "bg-workshop-500 text-white shadow" : darkMode ? "bg-white/10 text-white/70 hover:text-white" : "bg-steel-100 text-steel-600 hover:text-steel-900"
      )}
    >
      {children}
    </button>
  );
}

function LiveYardCard({
  name,
  people,
  darkMode,
  dense,
  onSelectEmployee
}: {
  name: string;
  people: { employee: Employee; quantity: number }[];
  darkMode: boolean;
  dense: boolean;
  onSelectEmployee: (employeeId: string) => void;
}) {
  const { t } = useT();
  const total = people.reduce((sum, person) => sum + person.quantity, 0);
  return (
    <div className={classNames("flex min-w-0 flex-col rounded-xl border p-4", darkMode ? "border-white/10 bg-steel-900/40" : "border-steel-100 bg-steel-50")}>
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <MapPin size={18} className="shrink-0 text-workshop-600" />
          <h3 className="truncate text-lg font-black">{name}</h3>
          <span className="shrink-0 rounded-full bg-workshop-100 px-2 py-0.5 text-xs font-black text-workshop-700">{people.length}</span>
        </div>
        <div className="shrink-0 text-right">
          <p className="text-2xl font-black tabular-nums text-workshop-700">{wholeNumber(total)}</p>
          <p className="text-[10px] font-bold uppercase tracking-wide text-steel-400">{t("pallets")}</p>
        </div>
      </div>
      {people.length === 0 ? (
        <p className={classNames("rounded-lg border border-dashed p-6 text-center text-sm font-bold", darkMode ? "border-white/10 text-steel-300" : "border-steel-200 text-steel-400")}>
          {t("No production yet")}
        </p>
      ) : (
        <div className={classNames("grid gap-2", dense ? "grid-cols-1" : "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3")}>
          {people.map((person, index) => (
            <button
              key={person.employee.id}
              type="button"
              onClick={() => onSelectEmployee(person.employee.id)}
              className={classNames(
                "flex items-center gap-2.5 rounded-lg border p-2 text-left transition-colors",
                darkMode ? "border-white/10 bg-white/[0.03] hover:bg-white/[0.08]" : "border-steel-100 bg-white hover:border-workshop-300"
              )}
            >
              <span className="w-5 shrink-0 text-center text-sm font-black tabular-nums text-steel-400">{index + 1}</span>
              <Avatar employee={person.employee} size="sm" />
              <span className="min-w-0 flex-1 truncate text-sm font-black">{person.employee.name}</span>
              <span className="shrink-0 text-lg font-black tabular-nums text-workshop-700">{wholeNumber(person.quantity)}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function Dashboard({
  settings,
  darkMode,
  countSheets,
  entries,
  locations,
  shifts,
  palletTypes,
  employees,
  onSelectEmployee
}: {
  settings: PayrollSettings;
  darkMode: boolean;
  countSheets: CountSheet[];
  entries: DailyEntry[];
  locations: Location[];
  shifts: Shift[];
  palletTypes: PalletType[];
  employees: Employee[];
  onSelectEmployee: (employeeId: string) => void;
}) {
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");

  const filteredEntries = useMemo(
    () => entries.filter((entry) => (!from || entry.date >= from) && (!to || entry.date <= to)),
    [entries, from, to]
  );
  const report = useMemo(
    () => buildReport(filteredEntries, palletTypes, employees, locations, settings),
    [filteredEntries, palletTypes, employees, locations, settings]
  );
  const countSheetStats = buildCountSheetStats(countSheets, entries, locations, shifts);

  function applyPreset(preset: number | "month" | "all") {
    if (preset === "all") {
      setFrom("");
      setTo("");
      return;
    }
    const end = new Date();
    const start = new Date();
    if (preset === "month") start.setDate(1);
    else start.setDate(end.getDate() - (preset - 1));
    setFrom(formatLocalDate(start));
    setTo(formatLocalDate(end));
  }

  const rangeLabel = from || to ? `${from || "start"} → ${to || "today"}` : "All time";

  return (
    <div className="grid gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-2xl font-black">Dashboard</h2>
          <p className={classNames("text-sm", darkMode ? "text-steel-100" : "text-steel-500")}>Showing: {rangeLabel}</p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <Label title="Date range" icon={<CalendarDays size={16} />}>
            <CalendarField
              allowClear
              placeholder="All time"
              value={{ mode: from && to && from !== to ? "range" : "day", start: from, end: to || from }}
              onChange={(selection) => {
                if (selection.mode === "day") {
                  setFrom(selection.start);
                  setTo(selection.start);
                } else {
                  setFrom(selection.start);
                  setTo(selection.end);
                }
              }}
            />
          </Label>
          <div className="flex flex-wrap gap-1">
            <button type="button" className="touch-target rounded bg-steel-900 px-3 text-sm font-black text-white" onClick={() => applyPreset(7)}>7d</button>
            <button type="button" className="touch-target rounded bg-steel-900 px-3 text-sm font-black text-white" onClick={() => applyPreset(30)}>30d</button>
            <button type="button" className="touch-target rounded bg-steel-900 px-3 text-sm font-black text-white" onClick={() => applyPreset("month")}>Month</button>
            <button type="button" className="touch-target rounded bg-workshop-500 px-3 text-sm font-black text-white" onClick={() => applyPreset("all")}>All</button>
          </div>
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Metric label="Total Quantity" value={wholeNumber(report.summary.quantity)} />
        <Metric label="Piece Pay" value={currency(report.summary.piecePay)} />
        <Metric label="Make-up Pay" value={currency(report.summary.makeup)} />
        <Metric label="Total Payroll" value={currency(report.summary.totalPay)} />
        <Metric label="Min Wage" value={`${currency(settings.minimumWage)}/hr`} />
      </div>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <Metric label="Count Sheets Today" value={wholeNumber(countSheetStats.uploadedToday)} />
        <Metric label="Pending Review" value={wholeNumber(countSheetStats.pending)} />
        <Metric label="Approved" value={wholeNumber(countSheetStats.approved)} />
        <Metric label="Rejected" value={wholeNumber(countSheetStats.rejected)} />
        <Metric label="Missing Count Sheets" value={wholeNumber(countSheetStats.missing.length)} />
      </div>
      {countSheetStats.missing.length > 0 && (
        <div className="rounded border border-steel-200 bg-steel-100 p-3 text-sm font-bold text-steel-900">
          Missing count sheets: {countSheetStats.missing.slice(0, 6).join(", ")}
          {countSheetStats.missing.length > 6 ? ` +${countSheetStats.missing.length - 6} more` : ""}
        </div>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        <div className={classNames("h-80 rounded border p-3", darkMode ? "border-white/10 bg-white/[0.08]" : "border-steel-100 bg-white")}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={report.byPallet.slice(0, 10)}>
              <CartesianGrid strokeDasharray="3 3" />
              <XAxis dataKey="label" hide />
              <YAxis />
              <Tooltip />
              <Bar dataKey="quantity" fill="#2a6b40" name="Quantity" />
            </BarChart>
          </ResponsiveContainer>
        </div>
        <Leaderboard rows={report.byEmployee} onSelectEmployee={onSelectEmployee} />
      </div>
      <BreakdownTable title="Totals by Pallet Type" rows={report.byPallet} />
    </div>
  );
}

// Live check that the numbers reconcile across screens. It flags pallets that
// were entered but aren't in the Pallet Types list (no name, no rate → paid $0
// and hidden from the live tracker), and confirms the internal totals foot:
// per-employee sum == per-pallet-type sum == grand total.
// Which unmatched pallets an admin has marked as dealt with. Keyed by pallet id
// with the quantity that was showing at the time, so if more production later
// lands on the same id the reminder comes back on its own.
const clearedUnknownKey = "mgp-cleared-unknown-pallets-v1";
function readClearedUnknown(): Record<string, number> {
  try {
    return JSON.parse(window.localStorage.getItem(clearedUnknownKey) ?? "{}") as Record<string, number>;
  } catch {
    return {};
  }
}

function ReconciliationCard({
  entries,
  report,
  palletTypes,
  employees,
  onReassign
}: {
  entries: DailyEntry[];
  report: ReturnType<typeof buildReport>;
  palletTypes: PalletType[];
  employees: Employee[];
  // Moves every stored pallet under an unknown id onto a real pallet type —
  // same people, same days, now counted and paid. Nothing is re-entered.
  onReassign: (unknownId: string, palletTypeId: string) => void;
}) {
  // The admin's pick of real pallet type per unknown id, before hitting Assign.
  const [assignPick, setAssignPick] = useState<Record<string, string>>({});
  // Each unmatched pallet id with the repairer/day lines that put it there, so
  // it is clear who entered it and when it needs re-entering.
  const unknownList = useMemo(() => {
    const totals = new Map<string, { id: string; quantity: number; rows: { employeeId: string; date: string; quantity: number }[] }>();
    for (const entry of entries) {
      for (const line of entry.lines ?? []) {
        if (findPalletType(palletTypes, line.palletTypeId)) continue;
        const quantity = Number(line.quantity || 0);
        const bucket = totals.get(line.palletTypeId) ?? { id: line.palletTypeId, quantity: 0, rows: [] };
        bucket.quantity += quantity;
        const existing = bucket.rows.find((row) => row.employeeId === entry.employeeId && row.date === entry.date);
        if (existing) existing.quantity += quantity;
        else bucket.rows.push({ employeeId: entry.employeeId, date: entry.date, quantity });
        totals.set(line.palletTypeId, bucket);
      }
    }
    return Array.from(totals.values())
      .map((item) => ({ ...item, rows: item.rows.sort((a, b) => a.date.localeCompare(b.date)) }))
      .sort((a, b) => b.quantity - a.quantity);
  }, [entries, palletTypes]);

  const [cleared, setCleared] = useState<Record<string, number>>({});
  useEffect(() => setCleared(readClearedUnknown()), []);
  function markCleared(id: string, quantity: number) {
    const next = { ...cleared, [id]: quantity };
    setCleared(next);
    try {
      window.localStorage.setItem(clearedUnknownKey, JSON.stringify(next));
    } catch {
      // Storage unavailable — the reminder simply stays visible.
    }
  }
  function restoreCleared() {
    setCleared({});
    try {
      window.localStorage.removeItem(clearedUnknownKey);
    } catch {
      // Nothing to do.
    }
  }
  // Still cleared only while the quantity is unchanged; new production on the
  // same id raises it again.
  const openUnknown = unknownList.filter((item) => cleared[item.id] !== item.quantity);
  const clearedCount = unknownList.length - openUnknown.length;
  const employeeName = (id: string) => employees.find((employee) => employee.id === id)?.name ?? id.replaceAll("-", " ");
  const dayLabel = (date: string) => new Date(`${date}T12:00:00`).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });

  const unknownQty = unknownList.reduce((sum, item) => sum + item.quantity, 0);
  const grandQty = report.summary.quantity;
  const byEmployeeQty = report.byEmployee.reduce((sum, row) => sum + row.quantity, 0);
  const byPalletQty = report.byPallet.reduce((sum, row) => (row.category === "QC Deductions" ? sum - row.quantity : sum + row.quantity), 0);
  const booksBalance = byEmployeeQty === grandQty && byPalletQty === grandQty;
  const trackerQty = grandQty - unknownQty;
  const ok = booksBalance && openUnknown.length === 0;

  return (
    <div className={classNames("rounded border-2 p-4", ok ? "border-workshop-300 bg-workshop-50" : "border-amber-300 bg-amber-50")}>
      <div className="flex items-center gap-2">
        {ok ? <CheckCircle2 size={20} className="text-workshop-700" /> : <ShieldCheck size={20} className="text-amber-700" />}
        <h3 className="text-lg font-black text-steel-900">
          {ok ? "Numbers reconcile" : `${openUnknown.length} unmatched pallet type${openUnknown.length === 1 ? "" : "s"} — needs attention`}
        </h3>
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-4">
        <div className="rounded border border-steel-100 bg-white p-3">
          <p className="text-xs font-bold uppercase tracking-wide text-steel-500">Total pallets (payroll)</p>
          <p className="text-2xl font-black text-steel-900">{wholeNumber(grandQty)}</p>
        </div>
        <div className="rounded border border-steel-100 bg-white p-3">
          <p className="text-xs font-bold uppercase tracking-wide text-steel-500">Shown on live tracker</p>
          <p className="text-2xl font-black text-steel-900">{wholeNumber(trackerQty)}</p>
        </div>
        <div className="rounded border border-steel-100 bg-white p-3">
          <p className="text-xs font-bold uppercase tracking-wide text-steel-500">Unmatched (no rate → $0)</p>
          <p className={classNames("text-2xl font-black", unknownQty > 0 ? "text-amber-700" : "text-steel-900")}>{wholeNumber(unknownQty)}</p>
        </div>
        <div className="rounded border border-steel-100 bg-white p-3">
          <p className="text-xs font-bold uppercase tracking-wide text-steel-500">Books balance</p>
          <p className={classNames("text-2xl font-black", booksBalance ? "text-workshop-700" : "text-red-700")}>{booksBalance ? "✓ Even" : "✗ Off"}</p>
        </div>
      </div>
      {openUnknown.length > 0 ? (
        <div className="mt-4 grid gap-3">
          <p className="text-sm font-bold text-steel-700">
            These pallets are saved on each repairer&apos;s entries below — nothing is lost — but they point at a pallet type that isn&apos;t in your Pallet Types list, so they pay $0 and don&apos;t show on the tracker. Pick what they actually were and hit <strong>Assign</strong>: every pallet moves onto that type, keeps its repairer and day, and gets paid. (If the right type is missing, add it under Admin → Pallet Types first. Clear only hides a reminder you&apos;ve decided to ignore.)
          </p>
          {openUnknown.map((item) => (
            <div key={item.id} className="overflow-hidden rounded-lg border border-amber-200 bg-white shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-amber-100 bg-amber-50/60 px-4 py-2.5">
                <div className="min-w-0">
                  <p className="truncate font-mono text-xs font-black text-steel-900">{item.id}</p>
                  <p className="text-[11px] font-bold uppercase tracking-wide text-steel-500">
                    {item.rows.length} {item.rows.length === 1 ? "entry" : "entries"} · {new Set(item.rows.map((row) => row.employeeId)).size} repairer
                    {new Set(item.rows.map((row) => row.employeeId)).size === 1 ? "" : "s"}
                  </p>
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  <span className="rounded-full bg-amber-100 px-3 py-1 text-sm font-black text-amber-800">{wholeNumber(item.quantity)} pallets · $0.00</span>
                  <select
                    className="field max-w-[230px] text-sm"
                    value={assignPick[item.id] ?? ""}
                    onChange={(event) => setAssignPick((current) => ({ ...current, [item.id]: event.target.value }))}
                  >
                    <option value="">What were these really?</option>
                    {palletTypes
                      .filter((pallet) => pallet.active)
                      .map((pallet) => (
                        <option key={pallet.id} value={pallet.id}>
                          {pallet.code} {pallet.description} ({currency(pallet.rate)})
                        </option>
                      ))}
                  </select>
                  <button
                    type="button"
                    disabled={!assignPick[item.id]}
                    className="touch-target rounded bg-workshop-500 px-3 py-1.5 text-sm font-black text-white transition-colors disabled:cursor-not-allowed disabled:opacity-40"
                    onClick={() => {
                      const target = palletTypes.find((pallet) => pallet.id === assignPick[item.id]);
                      if (!target) return;
                      if (!window.confirm(`Move these ${wholeNumber(item.quantity)} pallets onto ${target.code} ${target.description} (${currency(target.rate)} each)? Repairers and days stay exactly as entered.`)) return;
                      onReassign(item.id, target.id);
                    }}
                  >
                    Assign
                  </button>
                  <button
                    type="button"
                    className="touch-target rounded border border-steel-300 bg-white px-3 py-1.5 text-sm font-black text-steel-700 transition-colors hover:border-workshop-500 hover:text-workshop-700"
                    onClick={() => markCleared(item.id, item.quantity)}
                  >
                    Clear
                  </button>
                </div>
              </div>
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-steel-100 text-[11px] font-black uppercase tracking-wide text-steel-500">
                    <th className="px-4 py-1.5">Repairer</th>
                    <th className="px-4 py-1.5">Day entered</th>
                    <th className="px-4 py-1.5 text-right">Pallets</th>
                  </tr>
                </thead>
                <tbody>
                  {item.rows.map((row) => (
                    <tr key={`${row.employeeId}-${row.date}`} className="border-b border-steel-50 last:border-0 font-bold text-steel-900">
                      <td className="px-4 py-1.5">{employeeName(row.employeeId)}</td>
                      <td className="px-4 py-1.5 text-steel-600">{dayLabel(row.date)}</td>
                      <td className="px-4 py-1.5 text-right tabular-nums">{wholeNumber(row.quantity)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
        </div>
      ) : (
        <p className="mt-3 text-sm font-bold text-steel-600">
          {clearedCount > 0
            ? `Every pallet entered either resolves to a real type or has been cleared. Payroll, the production grid, the entry screen, and the live tracker count ${wholeNumber(trackerQty)} pallets for this selection.`
            : `Every pallet entered resolves to a real type with a rate. Payroll, the production grid, the entry screen, and the live tracker all count the same ${wholeNumber(grandQty)} pallets for this selection.`}
        </p>
      )}
      {clearedCount > 0 && (
        <p className="mt-3 flex flex-wrap items-center gap-2 text-xs font-bold text-steel-500">
          {clearedCount} cleared and hidden. They come back on their own if more production lands on them.
          <button type="button" className="rounded border border-steel-300 bg-white px-2 py-1 font-black text-steel-700 transition-colors hover:text-steel-900" onClick={restoreCleared}>
            Show cleared
          </button>
        </p>
      )}
      {!booksBalance && (
        <p className="mt-2 text-sm font-black text-red-700">
          Internal totals don&apos;t foot (employee {wholeNumber(byEmployeeQty)} · pallet {wholeNumber(byPalletQty)} · grand {wholeNumber(grandQty)}). Send this to your developer — it shouldn&apos;t happen.
        </p>
      )}
    </div>
  );
}

function Payroll({
  entries,
  countSheets,
  employees,
  locations,
  shifts,
  palletTypes,
  supplyTypes,
  showSupplyCost,
  settings,
  exportCsv,
  exportExcel,
  exportPdf,
  darkMode,
  onEditEntry,
  onViewEntry,
  onDeleteEntry,
  onSelectEmployee,
  onUpdateEntry,
  onUpdateEmployee
}: {
  entries: DailyEntry[];
  countSheets: CountSheet[];
  employees: Employee[];
  locations: Location[];
  shifts: Shift[];
  palletTypes: PalletType[];
  supplyTypes: SupplyType[];
  // Costs are admin-only; managers see counts.
  showSupplyCost: boolean;
  settings: PayrollSettings;
  exportCsv: (entries: DailyEntry[]) => void;
  exportExcel: (entries: DailyEntry[], amgSheets?: Record<string, TimecardSheet | undefined>, amgErrors?: Record<string, string | undefined>) => void;
  exportPdf: (entries: DailyEntry[], fileLabel?: string, amgSheets?: Record<string, TimecardSheet | undefined>, amgErrors?: Record<string, string | undefined>) => void;
  darkMode: boolean;
  onEditEntry: (entry: DailyEntry) => void;
  onViewEntry: (entry: DailyEntry) => void;
  onDeleteEntry: (id: string) => void;
  onSelectEmployee: (employeeId: string) => void;
  // Saves a corrected entry (stamped + synced): reassigning orphaned pallets
  // onto a real type, and writing imported hours onto entries.
  onUpdateEntry: (entry: DailyEntry) => void;
  // Remembers a person's AMG time-clock code after an hours import matches them.
  onUpdateEmployee: (employeeId: string, patch: Partial<Employee>) => void;
}) {
  const [showProductionSummary, setShowProductionSummary] = useState(false);
  const [employeeFilter, setEmployeeFilter] = useState("all");
  const [locationFilter, setLocationFilter] = useState("all");
  const [shiftFilter, setShiftFilter] = useState("all");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");

  const filteredEntries = useMemo(() => {
    return entries.filter((entry) => {
      if (employeeFilter !== "all" && entry.employeeId !== employeeFilter) return false;
      if (locationFilter !== "all" && entry.locationId !== locationFilter) return false;
      if (shiftFilter !== "all" && entry.shift !== shiftFilter) return false;
      if (startDate && entry.date < startDate) return false;
      if (endDate && entry.date > endDate) return false;
      return true;
    });
  }, [employeeFilter, endDate, entries, locationFilter, shiftFilter, startDate]);

  const report = useMemo(() => buildReport(filteredEntries, palletTypes, employees, locations, settings), [employees, filteredEntries, locations, palletTypes, settings]);

  // Rewrites every stored pallet line that references an unknown/orphaned
  // pallet id onto a real pallet type — in the day lines and inside each
  // phase — so the pallets keep their repairer and day and start paying.
  function reassignUnknownPallet(unknownId: string, palletTypeId: string) {
    const mapAndMerge = (lines: ProductionLine[] | undefined) => {
      const mapped = (lines ?? []).map((line) => (line.palletTypeId === unknownId ? { palletTypeId, quantity: line.quantity } : line));
      const byId = new Map<string, ProductionLine>();
      for (const line of mapped) {
        const existing = byId.get(line.palletTypeId);
        if (existing) byId.set(line.palletTypeId, { palletTypeId: line.palletTypeId, quantity: existing.quantity + line.quantity });
        else byId.set(line.palletTypeId, { ...line });
      }
      return Array.from(byId.values());
    };
    for (const entry of entries) {
      const uses =
        (entry.lines ?? []).some((line) => line.palletTypeId === unknownId) ||
        (entry.phases ?? []).some((phase) => (phase.lines ?? []).some((line) => line.palletTypeId === unknownId));
      if (!uses) continue;
      const phases = (entry.phases ?? []).map((phase) => ({ ...phase, lines: mapAndMerge(phase.lines) }));
      onUpdateEntry({ ...entry, lines: mapAndMerge(entry.lines), phases });
    }
  }

  // AMG Time hours import: parse the uploaded Timecard report, preview which
  // roster person each employee code belongs to, then apply the hours onto
  // that person's entries. Codes are remembered on the roster, so after the
  // first import the matching is automatic.
  const [hoursImport, setHoursImport] = useState<{ blocks: ImportedBlock[]; picks: Record<string, string>; error?: string } | null>(null);
  const [hoursImportBusy, setHoursImportBusy] = useState(false);
  const [hoursImportResult, setHoursImportResult] = useState("");

  function guessEmployeeForBlock(block: ImportedBlock): string {
    const byCode = employees.find((employee) => employee.timeclockCode === block.code);
    if (byCode) return byCode.id;
    // Name fallback: the report prints "MARIA REYES PINEDA", the roster says
    // "Maria Reyes" — match when at least first + last name both appear.
    const fileWords = new Set(normName(block.name).split(" ").filter(Boolean));
    if (fileWords.size === 0) return "";
    let best: { id: string; score: number } | null = null;
    for (const employee of employees) {
      const words = normName(employee.name).split(" ").filter(Boolean);
      const score = words.filter((word) => fileWords.has(word)).length;
      if (score >= 2 && (!best || score > best.score)) best = { id: employee.id, score };
    }
    return best?.id ?? "";
  }

  async function handleHoursFile(file: File) {
    setHoursImportBusy(true);
    setHoursImportResult("");
    try {
      let grid: unknown[][] = [];
      if (/\.csv$/i.test(file.name)) {
        grid = parseCsvGrid(await file.text());
      } else {
        const ExcelJSModule = await import("exceljs");
        const ExcelJS = ((ExcelJSModule as unknown as { default?: typeof ExcelJSModule }).default ?? ExcelJSModule) as typeof ExcelJSModule;
        const workbook = new ExcelJS.Workbook();
        await workbook.xlsx.load(await file.arrayBuffer());
        workbook.worksheets.forEach((sheet) => {
          sheet.eachRow({ includeEmpty: true }, (row) => {
            const cells: unknown[] = [];
            row.eachCell({ includeEmpty: true }, (cell, column) => {
              cells[column - 1] = normalizeExcelValue(cell.value);
            });
            grid.push(cells);
          });
        });
      }
      const blocks = parseTimecardGrid(grid);
      if (blocks.length === 0) {
        setHoursImport({
          blocks: [],
          picks: {},
          error: "No timecard data found in that file. Export the AMG Timecard report as Excel (.xlsx) or CSV — from Numbers use File → Export To → Excel."
        });
      } else {
        const picks: Record<string, string> = {};
        blocks.forEach((block) => {
          picks[block.code] = guessEmployeeForBlock(block);
        });
        setHoursImport({ blocks, picks });
      }
    } catch (error) {
      setHoursImport({ blocks: [], picks: {}, error: error instanceof Error ? error.message : "Could not read that file." });
    } finally {
      setHoursImportBusy(false);
    }
  }

  function applyHoursImport() {
    if (!hoursImport) return;
    let applied = 0;
    const skipped: string[] = [];
    const nameOf = (id: string) => employees.find((item) => item.id === id)?.name ?? id;
    for (const block of hoursImport.blocks) {
      const employeeId = hoursImport.picks[block.code];
      if (!employeeId) continue;
      const employee = employees.find((item) => item.id === employeeId);
      if (!employee) continue;
      if (employee.timeclockCode !== block.code) onUpdateEmployee(employeeId, { timeclockCode: block.code });
      const target = normName(employee.name);
      for (const day of block.days) {
        if (day.hours <= 0) continue;
        const dayEntries = entries.filter(
          (entry) => entry.date === day.date && normName(nameOf(entry.employeeId)) === target
        );
        if (dayEntries.length === 0) {
          skipped.push(`${employee.name} ${day.date.slice(5).replace("-", "/")}`);
          continue;
        }
        for (const entry of dayEntries) {
          // The AMG "Total" is paid hours net of unpaid lunch, so noLunch stops
          // the pay math from subtracting another half hour.
          onUpdateEntry({ ...entry, manualHours: day.hours, importedHours: day.hours, breakProfile: "noLunch" });
          applied++;
        }
      }
    }
    setHoursImportResult(
      `Hours applied to ${applied} entr${applied === 1 ? "y" : "ies"}.` +
        (skipped.length > 0 ? ` Skipped (no production entry that day): ${skipped.join(", ")}.` : "")
    );
    setHoursImport(null);
  }

  // Live AMG sync: the server logs into AMG with the stored credentials and
  // returns the same blocks the file importer produces, so the preview/apply
  // flow is identical — no export, no upload.
  async function syncFromAmg() {
    setHoursImportBusy(true);
    setHoursImportResult("");
    try {
      // Pull the filtered range when one is set; otherwise the last 7 days.
      const end = endDate || formatLocalDate(new Date());
      const start =
        startDate ||
        (() => {
          const from = new Date(`${end}T12:00:00`);
          from.setDate(from.getDate() - 6);
          return formatLocalDate(from);
        })();
      const response = await authedFetch("/api/hours-sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ startDate: start, endDate: end })
      });
      const result = (await response.json()) as { ok?: boolean; blocks?: ImportedBlock[]; error?: string };
      if (!response.ok || !result.ok || !result.blocks) {
        setHoursImport({ blocks: [], picks: {}, error: result.error || `AMG sync failed (${response.status}).` });
        return;
      }
      if (result.blocks.length === 0) {
        setHoursImport({ blocks: [], picks: {}, error: `AMG returned no hours between ${start} and ${end}.` });
        return;
      }
      const picks: Record<string, string> = {};
      result.blocks.forEach((block) => {
        picks[block.code] = guessEmployeeForBlock(block);
      });
      setHoursImport({ blocks: result.blocks, picks });
    } catch (error) {
      setHoursImport({ blocks: [], picks: {}, error: error instanceof Error ? error.message : "AMG sync failed." });
    } finally {
      setHoursImportBusy(false);
    }
  }

  return (
    <div className="grid gap-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-2xl font-black">Payroll Reports</h2>
          <p className={classNames("text-sm", darkMode ? "text-steel-100" : "text-steel-500")}>Detailed pallet breakdown, compliance pay, and export filters.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {/* Opens the AMG Time clock portal in its own tab, so hours can be
              checked against pallet pay without leaving this screen behind. */}
          <a
            href="https://amgwebtime.com"
            target="_blank"
            rel="noopener noreferrer"
            className="touch-target flex items-center gap-2 rounded border border-steel-300 bg-white px-4 py-2 font-black text-steel-900 transition-colors hover:border-workshop-500 hover:text-workshop-700"
          >
            <Clock size={19} />
            AMG Time Clock
            <ExternalLink size={15} className="text-steel-400" />
          </a>
          <button
            type="button"
            className="touch-target flex items-center gap-2 rounded border border-steel-300 bg-white px-4 py-2 font-black text-steel-900 transition-colors hover:border-workshop-500 hover:text-workshop-700"
            onClick={() => setShowProductionSummary(true)}
          >
            <BarChart3 size={19} />
            Production Summary
          </button>
          {/* AMG hours sync is parked for now: the buttons are hidden but the
              whole pipeline (API routes, lib/amgTime.ts, preview modal, file
              importer) stays wired — flip AMG_HOURS_SYNC_UI to true to bring
              it back exactly as it was. */}
          {AMG_HOURS_SYNC_UI && (
            <>
              {/* Pulls hours straight from AMG over the API — no export, no file. */}
              <button
                type="button"
                disabled={hoursImportBusy}
                className="touch-target flex items-center gap-2 rounded bg-steel-900 px-4 py-2 font-black text-white transition-colors hover:bg-steel-700 disabled:opacity-60"
                onClick={() => void syncFromAmg()}
              >
                {hoursImportBusy ? <Loader2 size={19} className="animate-spin" /> : <Clock size={19} />}
                {hoursImportBusy ? "Syncing…" : "Sync Hours from AMG"}
              </button>
              {/* Fallback: upload the AMG Timecard report (Excel/CSV) by hand. */}
              <label
                className={classNames(
                  "touch-target flex cursor-pointer items-center gap-2 rounded border border-steel-300 bg-white px-4 py-2 font-black text-steel-900 transition-colors hover:border-workshop-500",
                  hoursImportBusy && "pointer-events-none opacity-60"
                )}
              >
                <Download size={19} className="rotate-180" />
                Import Hours File
                <input
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  className="hidden"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = "";
                    if (file) void handleHoursFile(file);
                  }}
                />
              </label>
            </>
          )}
          <button type="button" className="touch-target flex items-center gap-2 rounded border border-steel-300 bg-white px-4 py-2 font-black text-steel-900" onClick={() => exportCsv(filteredEntries)}>
            <Download size={19} />
            Export CSV
          </button>
          <button type="button" className="touch-target flex items-center gap-2 rounded bg-[#1f7a4d] px-4 py-2 font-black text-white" onClick={() => exportExcel(filteredEntries)}>
            <Download size={19} />
            Export Excel
          </button>
          <button type="button" className="touch-target flex items-center gap-2 rounded bg-workshop-500 px-4 py-2 font-black text-white" onClick={() => exportPdf(filteredEntries)}>
            <Download size={19} />
            Pay PDF
          </button>
        </div>
      </div>

      {hoursImportResult && (
        <p className="rounded border border-steel-100 bg-white p-3 text-sm font-bold text-steel-700">{hoursImportResult}</p>
      )}

      {showProductionSummary && (
        <ProductionSummary
          entries={entries}
          locations={locations}
          palletTypes={palletTypes}
          supplyTypes={supplyTypes}
          settings={settings}
          darkMode={darkMode}
          onClose={() => setShowProductionSummary(false)}
        />
      )}

      {/* Import preview: confirm which roster person each AMG code belongs to,
          then apply. Assignments are saved on the roster for next time. */}
      {hoursImport && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-steel-900/70 p-4" onClick={() => setHoursImport(null)}>
          <div className="max-h-[85vh] w-full max-w-2xl overflow-y-auto rounded border border-steel-100 bg-white p-5 text-steel-900" onClick={(event) => event.stopPropagation()}>
            <h3 className="text-xl font-black">Import Hours — AMG Timecard</h3>
            {hoursImport.error ? (
              <p className="mt-3 font-bold text-red-700">{hoursImport.error}</p>
            ) : (
              <>
                <p className="mt-1 text-sm text-steel-500">
                  Check who each timecard belongs to, then apply. The code is remembered so next week matches automatically.
                </p>
                <div className="mt-4 grid gap-3">
                  {hoursImport.blocks.map((block) => {
                    const totalHours = block.days.reduce((total, day) => total + day.hours, 0);
                    return (
                      <div key={block.code} className="rounded border border-steel-100 p-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <strong>Code {block.code}</strong>
                            {block.name ? <span> — {block.name}</span> : null}
                            <span className="ml-2 text-sm font-bold text-steel-500">{totalHours.toFixed(2)} hrs</span>
                          </div>
                          <select
                            className="field max-w-[240px]"
                            value={hoursImport.picks[block.code] ?? ""}
                            onChange={(event) =>
                              setHoursImport({ ...hoursImport, picks: { ...hoursImport.picks, [block.code]: event.target.value } })
                            }
                          >
                            <option value="">— Don't import —</option>
                            {[...employees]
                              .filter((employee) => employee.role !== "supervisor")
                              .sort((a, b) => compareByLastName(a.name, b.name))
                              .map((employee) => (
                                <option key={employee.id} value={employee.id}>
                                  {employee.name}
                                </option>
                              ))}
                          </select>
                        </div>
                        <p className="mt-2 flex flex-wrap gap-1.5 text-xs font-bold text-steel-600">
                          {block.days
                            .filter((day) => day.hours > 0)
                            .map((day) => (
                              <span key={day.date} className="rounded bg-steel-100 px-2 py-0.5">
                                {day.date.slice(5).replace("-", "/")} · {day.hours.toFixed(2)}h
                              </span>
                            ))}
                        </p>
                      </div>
                    );
                  })}
                </div>
                <div className="mt-4 flex justify-end gap-2">
                  <button type="button" className="touch-target rounded border border-steel-300 px-4 py-2 font-black text-steel-900" onClick={() => setHoursImport(null)}>
                    Cancel
                  </button>
                  <button type="button" className="touch-target rounded bg-workshop-500 px-4 py-2 font-black text-white" onClick={applyHoursImport}>
                    Apply hours
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      <div className="grid gap-3 md:grid-cols-5">
        <FilterSelect label="Employee" value={employeeFilter} onChange={setEmployeeFilter} options={[{ id: "all", name: "All Employees" }, ...[...employees].sort((a, b) => compareByLastName(a.name, b.name)).map((employee) => ({ id: employee.id, name: employee.name }))]} />
        <FilterSelect label="Location" value={locationFilter} onChange={setLocationFilter} options={[{ id: "all", name: "All Locations" }, ...locations.map((location) => ({ id: location.id, name: location.name }))]} />
        <FilterSelect label="Shift" value={shiftFilter} onChange={setShiftFilter} options={[{ id: "all", name: "All Shifts" }, ...shifts.map((shift) => ({ id: shift, name: shift }))]} />
        <Label title="Date" icon={<CalendarDays size={17} />}>
          <CalendarField
            allowClear
            value={{ mode: startDate && endDate && startDate !== endDate ? "range" : "day", start: startDate, end: endDate || startDate }}
            onChange={(selection) => {
              if (selection.mode === "day") {
                setStartDate(selection.start);
                setEndDate(selection.start);
              } else {
                setStartDate(selection.start);
                setEndDate(selection.end);
              }
            }}
          />
        </Label>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-6">
        <Metric label="Quantity" value={wholeNumber(report.summary.quantity)} />
        <Metric label="Gross Piece Pay" value={currency(report.summary.piecePay)} />
        <Metric label="Make-up Pay" value={currency(report.summary.makeup)} />
        <Metric label="Daily OT" value={`${report.summary.dailyOvertime.toFixed(2)} hrs`} />
        <Metric label="Min Wage" value={`${currency(settings.minimumWage)}/hr`} />
        <Metric label="Total Pay" value={currency(report.summary.totalPay)} />
      </div>

      <ReconciliationCard entries={filteredEntries} report={report} palletTypes={palletTypes} employees={employees} onReassign={reassignUnknownPallet} />

      <EmployeeTable rows={report.byEmployee} onSelectEmployee={onSelectEmployee} />
      <BreakdownTable title="Quantities by Type" rows={report.byPallet} />
      <SuppliesBreakdown entries={filteredEntries} employees={employees} supplyTypes={supplyTypes} showCost={showSupplyCost} />
      <EntryHistory
        entries={filteredEntries}
        countSheets={countSheets}
        employees={employees}
        locations={locations}
        palletTypes={palletTypes}
        settings={settings}
        onEditEntry={onEditEntry}
        onViewEntry={onViewEntry}
        onDeleteEntry={onDeleteEntry}
        onSelectEmployee={onSelectEmployee}
      />
    </div>
  );
}

function WeekControls({ selectedWeek, onWeekChange }: { selectedWeek: string; onWeekChange: (week: string) => void }) {
  return (
    <div className="grid grid-cols-[44px_1fr_44px_auto] gap-2">
      <button type="button" aria-label="Previous week" className="touch-target rounded bg-steel-900 font-black text-white" onClick={() => onWeekChange(addDays(selectedWeek, -7))}>
        ‹
      </button>
      <CalendarField
        lockWeek
        value={{ mode: "week", start: selectedWeek, end: addDays(selectedWeek, 6) }}
        onChange={(selection) => onWeekChange(getWeekKey(selection.start))}
      />
      <button type="button" aria-label="Next week" className="touch-target rounded bg-steel-900 font-black text-white" onClick={() => onWeekChange(addDays(selectedWeek, 7))}>
        ›
      </button>
      <button type="button" className="touch-target rounded bg-safety-400 px-3 font-black text-steel-900" onClick={() => onWeekChange(getWeekKey(today))}>
        Current
      </button>
    </div>
  );
}

function entryToForm(entry: DailyEntry, palletTypes: PalletType[]): EntryForm {
  const entryLines = new Map<string, number>();
  const entryParts = new Map<string, number[]>();
  for (const line of entry.lines) {
    const resolvedId = getResolvedPalletTypeId(palletTypes, line.palletTypeId);
    entryLines.set(resolvedId, (entryLines.get(resolvedId) ?? 0) + line.quantity);
    if (Array.isArray(line.parts) && line.parts.length) {
      entryParts.set(resolvedId, [...(entryParts.get(resolvedId) ?? []), ...line.parts]);
    }
  }
  const lineIds = new Set([...palletTypes.map((pallet) => pallet.id), ...entryLines.keys()]);

  return {
    date: entry.date,
    employeeId: entry.employeeId,
    locationId: entry.locationId,
    shift: entry.shift,
    lines: Array.from(lineIds).map((palletTypeId) => {
      const parts = entryParts.get(palletTypeId);
      return {
        palletTypeId,
        quantity: entryLines.get(palletTypeId) ?? 0,
        ...(parts && parts.length > 1 ? { parts } : {})
      };
    }),
    phases: normalizePhases(entry.phases),
    supplies: (entry.supplies ?? []).filter((line) => line.quantity !== 0),
    clockIn: entry.clockIn,
    clockOut: entry.clockOut,
    manualHours: entry.manualHours,
    breakProfile: entry.breakProfile,
    notes: entry.notes ?? ""
  };
}

function getWeekDays(weekStart: string) {
  return Array.from({ length: 6 }, (_value, index) => addDays(weekStart, index));
}

function addDays(dateValue: string, days: number) {
  const date = new Date(`${dateValue}T12:00:00`);
  date.setDate(date.getDate() + days);
  return date.toISOString().slice(0, 10);
}

function formatDayHeader(dateValue: string) {
  const date = new Date(`${dateValue}T12:00:00`);
  return new Intl.DateTimeFormat("en-US", { weekday: "short", month: "numeric", day: "numeric" }).format(date);
}

// A saved entry's date shown in full — month name, day, and year (e.g.
// "July 22, 2026") — instead of the raw YYYY-MM-DD. Falls back to the raw
// value if it can't be parsed.
function formatEntryDate(dateValue: string) {
  const date = new Date(`${dateValue}T12:00:00`);
  if (Number.isNaN(date.getTime())) return dateValue;
  return new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", year: "numeric" }).format(date);
}

function ProductionGrid({
  entries,
  countSheets,
  supplyTypes,
  showSupplyCost,
  employees,
  locations,
  palletTypes,
  settings,
  selectedWeek,
  onWeekChange,
  onSelectEmployee,
  onEditEntry,
  onViewEntry,
  onDeleteEntry,
  onUpdateEntry,
  onUpdateEmployee,
  palletOrder,
  exportCsv,
  exportExcel,
  exportPdf
}: {
  entries: DailyEntry[];
  countSheets: CountSheet[];
  employees: Employee[];
  locations: Location[];
  palletTypes: PalletType[];
  supplyTypes: SupplyType[];
  // Managers can reach this screen, so supply cost is shown only to admins.
  showSupplyCost: boolean;
  settings: PayrollSettings;
  selectedWeek: string;
  onWeekChange: (week: string) => void;
  onSelectEmployee: (employeeId: string) => void;
  onEditEntry: (entry: DailyEntry) => void;
  onViewEntry: (entry: DailyEntry) => void;
  onDeleteEntry: (id: string) => void;
  // Writes a corrected entry through the normal save path (stamped + synced).
  onUpdateEntry: (entry: DailyEntry) => void;
  // Saves a roster change (used to remember each person's AMG code).
  onUpdateEmployee: (id: string, patch: Partial<Employee>) => void;
  // This account's preferred pallet-row order — the same one the entry screen
  // uses, so both screens read in the viewer's arrangement.
  palletOrder: string[];
  // Export the currently-shown week's entries as CSV / multi-sheet Excel.
  exportCsv: (entries: DailyEntry[]) => void;
  exportExcel: (entries: DailyEntry[], amgSheets?: Record<string, TimecardSheet | undefined>, amgErrors?: Record<string, string | undefined>) => void;
  exportPdf: (entries: DailyEntry[], fileLabel?: string, amgSheets?: Record<string, TimecardSheet | undefined>, amgErrors?: Record<string, string | undefined>) => void;
}) {
  const weekDays = getWeekDays(selectedWeek);
  const weekEntries = entries.filter((entry) => weekDays.includes(entry.date));
  // Optional single-yard view. "all" shows every yard. When a yard is picked,
  // the whole grid — cards, week totals, and exports — scopes to that yard.
  const [yardFilter, setYardFilter] = useState("all");
  // Type a name to jump straight to one repairer's card(s).
  const [searchQuery, setSearchQuery] = useState("");
  // Count sheet opened over the grid, as a list plus which one is showing, so
  // the viewer can page through a phase's sheets without closing.
  const [lightbox, setLightbox] = useState<{ photos: { url: string; label: string }[]; index: number } | null>(null);
  // Which repairer/day the phase breakdown pop-up is showing, opened from a day
  // in that repairer's Daily Totals row.
  const [dayDetail, setDayDetail] = useState<{ employeeId: string; employeeName: string; date: string } | null>(null);
  // Per-person time card upload (photo of the physical card). The photo goes
  // through the same storage pipeline as phase photos and hangs off the
  // person's newest entry of the shown week, so it syncs like everything else.
  const [uploadingTimeCardFor, setUploadingTimeCardFor] = useState<string | null>(null);
  async function handleTimeCardUpload(employeeId: string, weekEntriesForPerson: DailyEntry[], files: File[]) {
    if (files.length === 0 || uploadingTimeCardFor) return;
    const target = [...weekEntriesForPerson].sort(
      (a, b) => b.date.localeCompare(a.date) || (b.createdAt ?? "").localeCompare(a.createdAt ?? "")
    )[0];
    if (!target) return;
    setUploadingTimeCardFor(employeeId);
    try {
      const compressed = await Promise.all(files.map((file) => compressImage(file)));
      const body = new FormData();
      compressed.forEach((file) => body.append("photos", file));
      body.append("scope", `timecard-${employeeId}`);
      const response = await authedFetch("/api/entry-photos", { method: "POST", body });
      const result = (await response.json()) as { urls?: string[]; error?: string };
      if (Array.isArray(result.urls) && result.urls.length > 0) {
        onUpdateEntry({ ...target, timeCardPhotoUrls: [...(target.timeCardPhotoUrls ?? []), ...result.urls] });
      } else {
        window.alert(result.error || "Time card upload failed — try again.");
      }
    } catch {
      window.alert("Time card upload failed — check the connection and try again.");
    } finally {
      setUploadingTimeCardFor(null);
    }
  }
  function removeTimeCardPhoto(entry: DailyEntry, url: string) {
    if (!window.confirm("Remove this time card photo?")) return;
    onUpdateEntry({ ...entry, timeCardPhotoUrls: (entry.timeCardPhotoUrls ?? []).filter((item) => item !== url) });
  }
  // ===== AMG Timecard paper, the original file =====
  // The admin uploads AMG's weekly Timecard report PDF once. It is split into
  // each person's untouched original page(s) and stored per week; the
  // "Time Card PDF" button on every card opens that person's page for the
  // shown week. Nothing is redrawn or recalculated.
  const [amgUploadBusy, setAmgUploadBusy] = useState(false);
  const [amgUploadResult, setAmgUploadResult] = useState<{
    rangeLabel: string;
    matched: Array<{ code: string; amgName: string; person: string }>;
    unmatched: Array<{ code: string; amgName: string }>;
    picks: Record<string, string>;
  } | null>(null);
  const [timecardBusyFor, setTimecardBusyFor] = useState<string | null>(null);
  // Hidden "AMG" drop-down under each card's Daily Totals: click to reveal
  // that person's live AMG numbers for the shown week (clock in/out, hours,
  // overtime per day), pulled fresh from AMG every time it's opened and
  // whenever the week changes while open.
  const [amgRowOpen, setAmgRowOpen] = useState<Record<string, boolean>>({});
  const [amgRowData, setAmgRowData] = useState<Record<string, { loading: boolean; error?: string; sheet?: import("@/lib/amgTime").TimecardSheet }>>({});

  const loadAmgRow = useCallback(
    async (employeeId: string, week: string) => {
      setAmgRowData((current) => ({ ...current, [employeeId]: { ...current[employeeId], loading: true, error: undefined } }));
      try {
        const response = await authedFetch(`/api/timecards/live?weekStart=${encodeURIComponent(week)}&employeeId=${encodeURIComponent(employeeId)}`);
        const result = (await response.json()) as { ok?: boolean; sheet?: import("@/lib/amgTime").TimecardSheet; error?: string; detail?: string };
        if (response.ok && result.ok && result.sheet) {
          setAmgRowData((current) => ({ ...current, [employeeId]: { loading: false, sheet: result.sheet } }));
        } else {
          setAmgRowData((current) => ({
            ...current,
            [employeeId]: {
              loading: false,
              error:
                result.error === "not-matched"
                  ? result.detail || "Couldn't find this person in AMG by name — upload one AMG Timecard PDF to match them once."
                  : result.error || "AMG didn't answer — try again."
            }
          }));
        }
      } catch {
        setAmgRowData((current) => ({ ...current, [employeeId]: { loading: false, error: "AMG didn't answer — check the connection and try again." } }));
      }
    },
    []
  );

  function toggleAmgRow(employeeId: string) {
    const opening = !amgRowOpen[employeeId];
    setAmgRowOpen((current) => ({ ...current, [employeeId]: opening }));
    if (opening) void loadAmgRow(employeeId, selectedWeek);
  }

  // Open drop-downs follow the week on screen: when the week flips, they're
  // re-pulled as part of the one crew-wide request below, not one by one.
  const amgOpenIdsKey = Object.keys(amgRowOpen)
    .filter((id) => amgRowOpen[id])
    .sort()
    .join(",");

  // Weekly bonus. Each repairer's hours come live from AMG. The whole crew is
  // pulled in ONE request: the server logs into AMG once and asks for everyone
  // in a single batched call per endpoint, so every row fills in at the same
  // moment and AMG sees a handful of calls instead of several per person.
  //
  // Counts in-flight batches instead of a boolean: the auto-load effect can
  // fire again (crew changes, week flips) while an earlier batch is still
  // running, and a boolean guard would silently drop the second one.
  const [bonusBatches, setBonusBatches] = useState(0);
  const bonusBusy = bonusBatches > 0;
  // Who has already been pulled, and for which week, so re-renders and search
  // filtering don't re-hit AMG for people already loaded.
  const bonusLoaded = useRef<{ week: string; ids: Set<string> }>({ week: "", ids: new Set<string>() });

  const calculateBonuses = useCallback(
    async (employeeIds: string[], week: string) => {
      if (employeeIds.length === 0) return;
      setBonusBatches((count) => count + 1);
      const ids = Array.from(new Set(employeeIds));
      setAmgRowData((current) => {
        const next = { ...current };
        for (const id of ids) next[id] = { ...current[id], loading: true, error: undefined };
        return next;
      });
      const failAll = (error: string) =>
        setAmgRowData((current) => {
          const next = { ...current };
          for (const id of ids) next[id] = { loading: false, error };
          return next;
        });
      try {
        const response = await authedFetch("/api/timecards/live", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ weekStart: week, employeeIds: ids })
        });
        const result = (await response.json()) as {
          ok?: boolean;
          error?: string;
          results?: Record<string, { ok: true; sheet: import("@/lib/amgTime").TimecardSheet } | { ok: false; error: string; detail?: string }>;
        };
        if (!response.ok || !result.ok || !result.results) {
          failAll(result.error || "AMG didn't answer — try again.");
          return;
        }
        const rows = result.results;
        // One state update for the whole crew, so every row appears together.
        setAmgRowData((current) => {
          const next = { ...current };
          for (const id of ids) {
            const row = rows[id];
            if (row?.ok) {
              next[id] = { loading: false, sheet: row.sheet };
            } else {
              next[id] = {
                loading: false,
                error:
                  row?.error === "not-matched"
                    ? row.detail || "Couldn't find this person in AMG by name — upload one AMG Timecard PDF to match them once."
                    : row?.error || "AMG didn't answer — try again."
              };
            }
          }
          return next;
        });
      } catch {
        failAll("AMG didn't answer — check the connection and try again.");
      } finally {
        setBonusBatches((count) => count - 1);
      }
    },
    []
  );

  // Forces a fresh pull for everyone currently shown, ignoring what's cached.
  function refreshBonuses(employeeIds: string[]) {
    bonusLoaded.current = { week: selectedWeek, ids: new Set(employeeIds) };
    void calculateBonuses(employeeIds, selectedWeek);
  }

  // Everyone's loaded AMG week, for the Pay PDF's hours / pay / bonus lines.
  function amgSheetsById(): Record<string, TimecardSheet | undefined> {
    return Object.fromEntries(Object.entries(amgRowData).map(([id, state]) => [id, state.sheet]));
  }

  // Why each person's AMG week didn't load, so the export says so instead of
  // a generic "not loaded".
  function amgErrorsById(): Record<string, string | undefined> {
    return Object.fromEntries(Object.entries(amgRowData).map(([id, state]) => [id, state.error]));
  }

  async function handleAmgReportUpload(file: File) {
    if (amgUploadBusy) return;
    setAmgUploadBusy(true);
    try {
      const { splitAmgTimecardPdf } = await import("@/lib/amgPdfSplit");
      const split = await splitAmgTimecardPdf(file);
      const response = await authedFetch("/api/timecards", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          weekStart: split.weekStart,
          blocks: split.blocks.map((block) => ({ code: block.code, pdfBase64: block.pdfBase64 }))
        })
      });
      const result = (await response.json()) as { ok?: boolean; error?: string };
      if (!response.ok || !result.ok) {
        window.alert(result.error || `Upload failed (${response.status}).`);
        return;
      }
      // Link each AMG code to a roster person: remembered code first, then by
      // name (report prints "MARIA REYES PINEDA", roster says "Maria Reyes").
      const matched: Array<{ code: string; amgName: string; person: string }> = [];
      const unmatched: Array<{ code: string; amgName: string }> = [];
      for (const block of split.blocks) {
        const byCode = employees.find((employee) => employee.timeclockCode === block.code);
        if (byCode) {
          matched.push({ code: block.code, amgName: block.name || block.code, person: byCode.name });
          continue;
        }
        const amgWords = new Set(normName(block.name).split(" ").filter(Boolean));
        let best: { employee: Employee; score: number } | null = null;
        let tied = false;
        for (const employee of employees) {
          const words = normName(employee.name).split(" ").filter(Boolean);
          const score = words.filter((word) => amgWords.has(word)).length;
          if (score < 2) continue;
          if (!best || score > best.score) {
            best = { employee, score };
            tied = false;
          } else if (score === best.score) {
            tied = true;
          }
        }
        if (best && !tied) {
          onUpdateEmployee(best.employee.id, { timeclockCode: block.code });
          matched.push({ code: block.code, amgName: block.name || block.code, person: best.employee.name });
        } else {
          unmatched.push({ code: block.code, amgName: block.name || block.code });
        }
      }
      setAmgUploadResult({ rangeLabel: split.rangeLabel, matched, unmatched, picks: {} });
    } catch (error) {
      window.alert(error instanceof Error ? error.message : "Couldn't read that PDF — is it the AMG Timecard report?");
    } finally {
      setAmgUploadBusy(false);
    }
  }

  async function openTimecardPdf(employee: Employee) {
    if (timecardBusyFor) return;
    // The tab opens on the click itself so popup blockers allow it; the AMG
    // page's address is filled in once the server hands it over. Pulling live
    // punches from AMG takes a few seconds, so the tab says so meanwhile.
    const tab = window.open("", "_blank");
    try {
      tab?.document.write(
        `<title>${escapeHtml(employee.name)} — time card</title>` +
          `<body style="margin:0;display:grid;place-items:center;height:100vh;font-family:-apple-system,sans-serif;background:#f8fafc;color:#334155">` +
          `<div style="text-align:center"><div style="font-size:38px">⏱</div>` +
          `<p style="font-weight:700">Pulling ${escapeHtml(employee.name)}&#39;s time card from AMG…</p>` +
          `<p style="color:#94a3b8;font-size:14px">This usually takes a few seconds.</p></div></body>`
      );
      tab?.document.close();
    } catch {
      // cross-origin quirk — the blank tab still works as a target
    }
    setTimecardBusyFor(employee.id);
    try {
      // The official uploaded paper wins when it exists for this week…
      const response = await authedFetch(`/api/timecards?weekStart=${encodeURIComponent(selectedWeek)}&employeeId=${encodeURIComponent(employee.id)}`);
      const result = (await response.json()) as { ok?: boolean; url?: string; error?: string };
      if (response.ok && result.ok && result.url) {
        if (tab) tab.location.href = result.url;
        else window.open(result.url, "_blank");
        return;
      }
      if (result.error && !["no-file", "not-matched"].includes(result.error)) {
        tab?.close();
        window.alert(result.error);
        return;
      }
      // …otherwise the sheet is built live from AMG, current up to the minute
      // and laid out identical to the paper.
      const liveResponse = await authedFetch(`/api/timecards/live?weekStart=${encodeURIComponent(selectedWeek)}&employeeId=${encodeURIComponent(employee.id)}`);
      const live = (await liveResponse.json()) as {
        ok?: boolean;
        sheet?: import("@/lib/amgTime").TimecardSheet;
        weekStart?: string;
        endDate?: string;
        error?: string;
        detail?: string;
      };
      if (liveResponse.ok && live.ok && live.sheet) {
        const { renderAmgTimecardPdf } = await import("@/lib/amgTimecardPdf");
        const blob = await renderAmgTimecardPdf(live.sheet, live.weekStart ?? selectedWeek, live.endDate ?? selectedWeek);
        const url = URL.createObjectURL(blob);
        if (tab) tab.location.href = url;
        else window.open(url, "_blank");
        return;
      }
      tab?.close();
      if (live.error === "not-matched") {
        window.alert(live.detail || `${employee.name} couldn't be found in AMG by name. Upload the week's AMG Timecard PDF (button up top) and match them once — it's remembered after that.`);
      } else {
        window.alert(live.error || "Couldn't open the time card — try again.");
      }
    } catch {
      tab?.close();
      window.alert("Couldn't open the time card — check the connection and try again.");
    } finally {
      setTimecardBusyFor(null);
    }
  }
  // Double-click any quantity cell to correct it in place. The typed number
  // becomes that repairer's day total for the pallet and saves immediately.
  const [editCell, setEditCell] = useState<{ employeeId: string; palletId: string; day: string } | null>(null);
  const [editValue, setEditValue] = useState("");
  const cancelEditRef = useRef(false);
  // Same in-place editing for the Supplies rows: double-click a day's count,
  // type the right number, and it saves for everyone — identical to how the
  // pallet cells above work.
  const [editSupplyCell, setEditSupplyCell] = useState<{ employeeId: string; supplyId: string; day: string } | null>(null);

  function commitSupplyCellEdit(employeeEntries: DailyEntry[], supplyTypeId: string, day: string) {
    setEditSupplyCell(null);
    const parsed = Number(editValue.trim());
    if (editValue.trim() === "" || Number.isNaN(parsed) || parsed < 0) return;
    const nextQty = Math.round(parsed);
    const dayEntries = employeeEntries
      .filter((entry) => entry.date === day)
      .sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""));
    if (dayEntries.length === 0) return;
    if (supplyCount(dayEntries, supplyTypeId) === nextQty) return;
    // The typed number lands on one entry — the one already carrying this
    // supply, else the day's newest — and is cleared from any others, so the
    // cell ends up showing exactly what was typed.
    const target =
      dayEntries.find((entry) => (entry.supplies ?? []).some((line) => line.supplyTypeId === supplyTypeId)) ?? dayEntries[0];
    for (const entry of dayEntries) {
      const without = (entry.supplies ?? []).filter((line) => line.supplyTypeId !== supplyTypeId);
      const isTarget = entry.id === target.id;
      const touched = isTarget || without.length !== (entry.supplies ?? []).length;
      if (!touched) continue;
      onUpdateEntry({ ...entry, supplies: isTarget && nextQty > 0 ? [...without, { supplyTypeId, quantity: nextQty }] : without });
    }
  }

  function commitCellEdit(employeeEntries: DailyEntry[], pallet: PalletType, day: string) {
    setEditCell(null);
    const parsed = Number(editValue.trim());
    if (editValue.trim() === "" || Number.isNaN(parsed) || parsed < 0) return;
    const nextQty = Math.round(parsed);
    const matchesPallet = (id: string) => getResolvedPalletTypeId(palletTypes, id) === pallet.id;
    const dayEntries = employeeEntries
      .filter((entry) => entry.date === day)
      .sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""));
    if (dayEntries.length === 0) return;
    const currentQty = dayEntries.reduce(
      (total, entry) => total + entry.lines.reduce((sum, line) => sum + (matchesPallet(line.palletTypeId) ? line.quantity : 0), 0),
      0
    );
    if (currentQty === nextQty) return;
    // The typed number is written onto one entry — the one already carrying
    // this pallet, else the day's newest — and cleared from any other entry
    // that day, so the cell ends up showing exactly what was typed.
    const target = dayEntries.find((entry) => entry.lines.some((line) => matchesPallet(line.palletTypeId))) ?? dayEntries[0];
    for (const entry of dayEntries) {
      const phases = normalizePhases(entry.phases);
      let touched = false;
      let nextPhases = phases.map((phase) => {
        const kept = (phase.lines ?? []).filter((line) => !matchesPallet(line.palletTypeId));
        if (kept.length !== (phase.lines ?? []).length) touched = true;
        return { ...phase, lines: kept };
      });
      if (entry.id === target.id && nextQty > 0) {
        // Land the number on the phase that already had this pallet, else the
        // last phase, so pay and the phase breakdown stay consistent.
        let phaseIndex = -1;
        for (let i = phases.length - 1; i >= 0; i--) {
          if ((phases[i].lines ?? []).some((line) => matchesPallet(line.palletTypeId))) {
            phaseIndex = i;
            break;
          }
        }
        if (phaseIndex === -1) phaseIndex = Math.max(0, nextPhases.length - 1);
        nextPhases = nextPhases.map((phase, index) =>
          index === phaseIndex ? { ...phase, lines: [...(phase.lines ?? []), { palletTypeId: pallet.id, quantity: nextQty }] } : phase
        );
        touched = true;
      }
      if (!touched) continue;
      const withAmounts = nextPhases.map((phase) => ({ ...phase, amount: phasePalletCount(phase, palletTypes) }));
      onUpdateEntry({ ...entry, phases: withAmounts, lines: aggregatePhaseLines(withAmounts) });
    }
  }
  const gridEntries = yardFilter === "all" ? weekEntries : weekEntries.filter((entry) => entry.locationId === yardFilter);
  // Good pallets (rejects left out) per yard for this week and the 5 before,
  // for the Loads by yard panel.
  const yardLoads: YardLoads[] = (() => {
    const isReject = new Map(palletTypes.map((pallet) => [pallet.id, pallet.category === "QC Deductions"]));
    const weekStarts = Array.from({ length: 6 }, (_value, index) => addDays(selectedWeek, (index - 5) * 7));
    const firstDay = weekStarts[0];
    const lastDay = addDays(selectedWeek, 6);
    const byYard = new Map<string, number[]>();
    for (const entry of entries) {
      if (entry.date < firstDay || entry.date > lastDay) continue;
      const week = Math.min(5, Math.floor((Date.parse(`${entry.date}T00:00:00Z`) - Date.parse(`${firstDay}T00:00:00Z`)) / (7 * 86_400_000)));
      if (week < 0) continue;
      const good = entry.lines.reduce(
        (sum, line) => sum + (isReject.get(getResolvedPalletTypeId(palletTypes, line.palletTypeId)) ? 0 : Number(line.quantity || 0)),
        0
      );
      const weeks = byYard.get(entry.locationId) ?? [0, 0, 0, 0, 0, 0];
      weeks[week] += good;
      byYard.set(entry.locationId, weeks);
    }
    return [...locations]
      .filter((location) => location.active !== false || byYard.has(location.id))
      .sort((a, b) => yardRank(a.id) - yardRank(b.id))
      .map((location) => ({ id: location.id, name: location.name, weeks: byYard.get(location.id) ?? [0, 0, 0, 0, 0, 0] }));
  })();
  // Rows follow the viewer's personal pallet order — the same arrangement they
  // dragged together on the entry screen — with anything unarranged after it.
  const palletRank = new Map(palletOrder.map((id, index) => [id, index]));
  const activePallets = palletTypes
    .filter((pallet) => pallet.active || gridEntries.some((entry) => entry.lines.some((line) => line.palletTypeId === pallet.id)))
    .sort((a, b) => (palletRank.get(a.id) ?? Number.MAX_SAFE_INTEGER) - (palletRank.get(b.id) ?? Number.MAX_SAFE_INTEGER));
  const weekReport = buildReport(gridEntries, palletTypes, employees, locations, settings);

  const weekStart = weekDays[0];
  const weekEnd = weekDays[weekDays.length - 1];
  const [photoFrom, setPhotoFrom] = useState(weekStart);
  const [photoTo, setPhotoTo] = useState(weekEnd);
  // Repairer cards are always grouped by yard in the fixed order Fontana, Mesa,
  // Citrus. This chooses the order *within* each yard. (The old ungrouped
  // "name"/"qty" modes are migrated below — picking one used to drop the yard
  // grouping entirely, and the choice stuck in this browser.)
  const [sortMode, setSortMode] = useState<"name" | "qty">("name");
  // Restore the last-chosen sort on load, and remember it whenever it changes.
  // Read after mount (not in the initializer) so it can't cause a hydration
  // mismatch. Persists per browser via localStorage.
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem("mgp-production-grid-sort-v1");
      // Map the retired modes onto their within-yard equivalent, so a browser
      // that had "most pallets" saved keeps that preference but regains the
      // yard grouping.
      if (saved === "yard-qty" || saved === "qty") setSortMode("qty");
      else if (saved === "yard-name" || saved === "name") setSortMode("name");
    } catch {
      // ignore storage access issues
    }
  }, []);
  useEffect(() => {
    try {
      window.localStorage.setItem("mgp-production-grid-sort-v1", sortMode);
    } catch {
      // ignore storage access issues
    }
  }, [sortMode]);
  // Remember the chosen yard the same way (only restore it if it's still a real
  // yard, so a removed yard can't leave the grid stuck on an empty view).
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem("mgp-production-grid-yard-v1");
      if (saved && (saved === "all" || locations.some((location) => location.id === saved))) {
        setYardFilter(saved);
      }
    } catch {
      // ignore storage access issues
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    try {
      window.localStorage.setItem("mgp-production-grid-yard-v1", yardFilter);
    } catch {
      // ignore storage access issues
    }
  }, [yardFilter]);
  useEffect(() => {
    setPhotoFrom(weekStart);
    setPhotoTo(weekEnd);
  }, [weekStart, weekEnd]);

  const photoLocationName = (id: string) => locations.find((location) => location.id === id)?.name ?? id;
  const rangeSheets = countSheets.filter((sheet) => (!photoFrom || sheet.date >= photoFrom) && (!photoTo || sheet.date <= photoTo));
  const rangePhotos = rangeSheets.flatMap((sheet) => sheet.photos.map((photo) => ({ photo, sheet })));

  // Repairers shown this week (those with entries), with their week report, then
  // ordered by the chosen sort. Last name = the last word of the full name.
  // One card per repairer holding their whole week, even when it spans yards.
  // The card sits under the yard they did the most work at; the day columns
  // carry the yard for each day, so a week split across yards is readable
  // without splitting the person in two.
  const sortedCrew = Array.from(
    gridEntries
      .reduce((map, entry) => {
        const bucket = map.get(entry.employeeId) ?? { employeeId: entry.employeeId, employeeEntries: [] as DailyEntry[] };
        bucket.employeeEntries.push(entry);
        map.set(entry.employeeId, bucket);
        return map;
      }, new Map<string, { employeeId: string; employeeEntries: DailyEntry[] }>())
      .values()
  )
    .map((row) => {
      const employee = employees.find((item) => item.id === row.employeeId) ?? {
        id: row.employeeId,
        name: row.employeeId.replaceAll("-", " "),
        locationId: row.employeeEntries[0]?.locationId ?? "",
        shift: "AM" as Shift,
        active: true
      };
      // Pallets per yard, so the card lands under the yard they worked most.
      const perYard = new Map<string, number>();
      for (const entry of row.employeeEntries) {
        const report = buildReport([entry], palletTypes, employees, locations, settings);
        perYard.set(entry.locationId, (perYard.get(entry.locationId) ?? 0) + report.summary.quantity);
      }
      const yardsWorked = Array.from(perYard.keys()).sort((a, b) => yardRank(a) - yardRank(b));
      const primaryYard =
        Array.from(perYard.entries()).sort((a, b) => b[1] - a[1] || yardRank(a[0]) - yardRank(b[0]))[0]?.[0] ?? employee.locationId;
      // Which yard each day was worked at, for the column headers. More than one
      // yard in a single day is rare but possible, so they are joined.
      const yardByDay = new Map<string, string[]>();
      for (const entry of row.employeeEntries) {
        const list = yardByDay.get(entry.date) ?? [];
        if (!list.includes(entry.locationId)) list.push(entry.locationId);
        yardByDay.set(entry.date, list);
      }
      return {
        employee: { ...employee, locationId: primaryYard },
        employeeEntries: row.employeeEntries,
        employeeReport: buildReport(row.employeeEntries, palletTypes, employees, locations, settings),
        yardsWorked,
        yardByDay,
        // Pallets per yard, so a split week shows what each yard actually got.
        perYardQty: perYard
      };
    })
    .sort((a, b) => {
      // Yard always wins: Fontana, then Mesa, then Citrus. sortMode only orders
      // the repairers inside each yard.
      const byYard = yardRank(a.employee.locationId) - yardRank(b.employee.locationId);
      const byName = compareByLastName(a.employee.name, b.employee.name);
      const byQty = b.employeeReport.summary.quantity - a.employeeReport.summary.quantity;
      if (sortMode === "qty") return byYard || byQty || byName;
      return byYard || byName;
    });

  // The search narrows the cards to matching repairers (first or last name,
  // any part). Yard headings and counts follow what's actually shown.
  const searchActive = searchQuery.trim().length > 0;
  const visibleCrew = searchActive
    ? sortedCrew.filter((row) => row.employee.name.toLowerCase().includes(searchQuery.trim().toLowerCase()))
    : sortedCrew;

  // Bonus rows fill themselves in, everyone in ONE request. Pulls only the
  // people not already loaded for the week on screen (plus any open AMG
  // drop-downs), so re-renders and narrowing the search don't send AMG the
  // same request twice; flipping the week resets and pulls again.
  //
  // Waits a beat for the crew list to settle before pulling: entries can
  // arrive in waves (cache, then cloud), and pulling on each wave would split
  // the crew across several requests instead of one.
  const crewIdsKey = visibleCrew.map((row) => row.employee.id).join(",");
  useEffect(() => {
    if (!crewIdsKey && !amgOpenIdsKey) return;
    const timer = window.setTimeout(() => {
      if (bonusLoaded.current.week !== selectedWeek) {
        bonusLoaded.current = { week: selectedWeek, ids: new Set<string>() };
      }
      const wanted = new Set([...crewIdsKey.split(","), ...amgOpenIdsKey.split(",")].filter(Boolean));
      const pending = Array.from(wanted).filter((id) => !bonusLoaded.current.ids.has(id));
      if (pending.length === 0) return;
      for (const id of pending) bonusLoaded.current.ids.add(id);
      void calculateBonuses(pending, selectedWeek);
    }, 400);
    return () => window.clearTimeout(timer);
    // Opening a drop-down pulls that row itself (toggleAmgRow), so only the
    // week flip needs the open rows here, not every open/close.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [crewIdsKey, selectedWeek, calculateBonuses]);

  // Supplies spend for everyone currently shown — so narrowing to one yard or
  // searching a name narrows this too, rather than quietly reporting the whole
  // company while the cards below show one person.
  const spend = (() => {
    const visibleEntries = visibleCrew.flatMap((row) => row.employeeEntries);
    const lines = supplyTypes
      .filter((supply) => supply.active)
      .map((supply) => {
        const units = supplyCount(visibleEntries, supply.id);
        return {
          supply,
          units,
          cost: supplyCostFor(visibleEntries, supply),
          // A part-used box is the useful number for reordering: "1.5 boxes"
          // says more than "750 blades" when you're deciding what to buy.
          boxes: supply.unitsPerBox ? units / supply.unitsPerBox : null,
          pieces: supply.piecesPerUnit ? units * supply.piecesPerUnit : null
        };
      });
    const subtotal = lines.reduce((total, line) => total + line.cost, 0);
    // Tax only ever comes off lines whose supply is flagged taxable — with
    // none flagged (the current setup), tax is zero and the panel hides it.
    const anyTaxable = lines.some((line) => line.supply.taxable);
    const taxedCost = lines.reduce((total, line) => total + (line.supply.taxable ? line.cost : 0), 0);
    const tax = taxedCost * supplySalesTaxRate;
    // MGP's repair expense per pallet for what's on screen: supplies (with
    // tax) and repair pay, each over the pallets repaired. Uses each day's
    // supply price, so editing a price never changes older weeks.
    const pallets = visibleCrew.reduce((total, row) => total + row.employeeReport.summary.quantity, 0);
    const labor = visibleCrew.reduce((total, row) => total + row.employeeReport.summary.totalPay, 0);
    const total = subtotal + tax;
    return {
      lines,
      subtotal,
      taxedCost,
      tax,
      total,
      anyTaxable,
      pallets,
      labor,
      supplyPerPallet: pallets > 0 ? total / pallets : null,
      repairPerPallet: pallets > 0 ? (total + labor) / pallets : null
    };
  })();

  // ===== Nails per pallet (goal 18) =====
  // Rolls logged × nails-per-roll ÷ pallets repaired, for the week/yard on
  // screen. The tile up top shows everyone's average; the panel breaks it out
  // per yard; each card carries the person's own figure.
  const nailsPerRoll = supplyTypes.find((supply) => supply.id === "nail-rolls")?.piecesPerUnit ?? 300;
  const nppGoal = settings.nailsPerPalletGoal ?? 18;
  const nppHigh = settings.nailsPerPalletHigh ?? 19;
  const nppByPerson = new Map(
    visibleCrew.map((row) => {
      const nails = supplyCount(row.employeeEntries, "nail-rolls") * nailsPerRoll;
      const pallets = row.employeeReport.summary.quantity;
      return [row.employee.id, { nails, pallets, npp: nails > 0 && pallets > 0 ? nails / pallets : null }] as const;
    })
  );
  const nppYards = [...locations]
    .sort((a, b) => yardRank(a.id) - yardRank(b.id))
    .map((location) => {
      const rows = visibleCrew.filter((row) => row.employee.locationId === location.id);
      const nails = rows.reduce((total, row) => total + (nppByPerson.get(row.employee.id)?.nails ?? 0), 0);
      const pallets = rows.reduce((total, row) => total + row.employeeReport.summary.quantity, 0);
      return { location, crew: rows.length, nails, pallets, npp: nails > 0 && pallets > 0 ? nails / pallets : null };
    })
    .filter((yard) => yard.nails > 0);
  const nppTotal = (() => {
    const nails = [...nppByPerson.values()].reduce((total, row) => total + row.nails, 0);
    const pallets = visibleCrew.reduce((total, row) => total + row.employeeReport.summary.quantity, 0);
    return { nails, pallets, npp: nails > 0 && pallets > 0 ? nails / pallets : null };
  })();
  const nppPanelRef = useRef<HTMLDivElement>(null);

  return (
    <div className="grid gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-black">Production Grid</h2>
          <p className="text-sm text-steel-500">Weekly spreadsheet view by repairer, pallet type, day, and dollars.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {/* Jump to one repairer: filters the cards live as you type. */}
          <div className="relative">
            <Search size={17} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-steel-400" />
            <input
              type="search"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder="Search repairer…"
              aria-label="Search repairers"
              className="touch-target w-44 rounded border border-steel-300 bg-white py-2 pl-9 pr-3 font-bold text-steel-900 outline-none transition-colors focus:border-workshop-500 sm:w-52"
            />
            {searchActive && (
              <button
                type="button"
                aria-label="Clear search"
                className="absolute right-2 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-full text-steel-400 hover:bg-steel-100 hover:text-steel-700"
                onClick={() => setSearchQuery("")}
              >
                <X size={15} />
              </button>
            )}
          </div>
          {/* AMG's own weekly Timecard PDF, uploaded once: it's split into each
              person's original page and filed to their card for that week. */}
          <label
            className={classNames(
              "touch-target flex cursor-pointer items-center gap-2 rounded border border-steel-300 bg-white px-4 py-2 font-black text-steel-900 transition-colors hover:border-workshop-500",
              amgUploadBusy && "pointer-events-none opacity-60"
            )}
          >
            {amgUploadBusy ? <Loader2 size={19} className="animate-spin" /> : <Download size={19} className="rotate-180" />}
            {amgUploadBusy ? "Splitting…" : "Upload AMG Timecard"}
            <input
              type="file"
              accept="application/pdf,.pdf"
              className="hidden"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (file) void handleAmgReportUpload(file);
              }}
            />
          </label>
          {/* Export the week currently shown. Disabled when the week is empty. */}
          <button
            type="button"
            disabled={gridEntries.length === 0}
            className="touch-target flex items-center gap-2 rounded border border-steel-300 bg-white px-4 py-2 font-black text-steel-900 disabled:cursor-not-allowed disabled:opacity-50"
            onClick={() => exportCsv(gridEntries)}
          >
            <Download size={19} />
            Export CSV
          </button>
          <button
            type="button"
            disabled={gridEntries.length === 0}
            className="touch-target flex items-center gap-2 rounded bg-[#1f7a4d] px-4 py-2 font-black text-white disabled:cursor-not-allowed disabled:opacity-50"
            onClick={() => exportExcel(gridEntries, amgSheetsById(), amgErrorsById())}
          >
            <Download size={19} />
            Export Excel
          </button>
          <button
            type="button"
            disabled={gridEntries.length === 0}
            className="touch-target flex items-center gap-2 rounded bg-workshop-500 px-4 py-2 font-black text-white disabled:cursor-not-allowed disabled:opacity-50"
            onClick={() => exportPdf(gridEntries, undefined, amgSheetsById(), amgErrorsById())}
          >
            <Download size={19} />
            Pay PDF
          </button>
          <select
            aria-label="Sort repairers"
            className="touch-target rounded border border-steel-300 bg-white px-3 py-2 font-black text-steel-900"
            value={sortMode}
            onChange={(event) => setSortMode(event.target.value as "name" | "qty")}
          >
            <option value="name">Yard, then last name (A–Z)</option>
            <option value="qty">Yard, then most pallets</option>
          </select>
          <WeekControls selectedWeek={selectedWeek} onWeekChange={onWeekChange} />
        </div>
      </div>

      {/* Which yard to show. Buttons rather than a dropdown so the choice is
          visible at a glance and matches the yard picker on the other screens.
          The selection is remembered per browser. */}
      <div className="no-scrollbar flex gap-2 overflow-x-auto">
        <YardToggle active={yardFilter === "all"} darkMode={false} onClick={() => setYardFilter("all")}>All Yards</YardToggle>
        {[...locations]
          .sort((a, b) => yardRank(a.id) - yardRank(b.id))
          .map((location) => (
            <YardToggle key={location.id} active={yardFilter === location.id} darkMode={false} onClick={() => setYardFilter(location.id)}>
              {location.name}
            </YardToggle>
          ))}
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-6">
        <Metric label="Week Quantity" value={wholeNumber(weekReport.summary.quantity)} />
        <Metric label="Piece Pay" value={currency(weekReport.summary.piecePay)} />
        <Metric label="Make-up Pay" value={currency(weekReport.summary.makeup)} />
        <Metric label="Overtime" value={`${weekReport.summary.dailyOvertime.toFixed(2)} hrs`} />
        <Metric label="Weekly Total" value={currency(weekReport.summary.totalPay)} />
        {/* Everyone's nails-per-pallet for the week on screen. Colored by the
            goal (18), and a tap jumps to the per-yard breakdown below. */}
        <button
          type="button"
          className={classNames(
            "rounded border-2 p-3 text-left transition-transform hover:scale-[1.02]",
            nppTotal.npp === null
              ? "border-steel-200 bg-white"
              : nppTone(nppTotal.npp, nppGoal, nppHigh) === "good"
                ? "border-workshop-500 bg-workshop-100"
                : nppTone(nppTotal.npp, nppGoal, nppHigh) === "watch"
                  ? "border-amber-500 bg-amber-50"
                  : "border-red-600 bg-red-50"
          )}
          onClick={() => nppPanelRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })}
        >
          <p className="text-xs font-black uppercase tracking-wide text-steel-500">Avg Nails / Pallet ↓</p>
          <p className={classNames("mt-1 text-2xl font-black", nppTotal.npp === null ? "text-steel-400" : nppToneText[nppTone(nppTotal.npp, nppGoal, nppHigh)])}>
            {nppTotal.npp === null ? "—" : nppTotal.npp.toFixed(1)}
          </p>
          <p className="text-xs font-bold text-steel-500">goal {nppGoal} — tap for yard breakdown</p>
        </button>
      </div>

      {/* Truck loads per yard this week (good pallets ÷ 600), ranked, with
          the last 6 weeks. Always every yard, so they can be compared. */}
      <LoadsByYard yards={yardLoads} weekLabel={`${formatDayHeader(weekDays[0])} – ${formatDayHeader(weekDays[weekDays.length - 1])}`} />

      {/* Nails per pallet by yard. Each person's own figure sits on their card. */}
      <div ref={nppPanelRef} className="overflow-hidden rounded border border-steel-100 bg-white text-steel-900">
        <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-steel-100 p-3">
          <div>
            <p className="text-sm font-black uppercase tracking-wide">Nails per pallet — by yard</p>
            <p className="text-xs font-bold text-steel-500">
              Rolls logged × {wholeNumber(nailsPerRoll)} nails ÷ pallets repaired · goal {nppGoal} · each person&apos;s own number is on their card below
            </p>
          </div>
          <p className="text-xs font-black">
            <span className="text-workshop-700">■ {nppGoal} or less: good</span> · <span className="text-amber-700">■ between: watch</span> ·{" "}
            <span className="text-red-700">■ {nppHigh} or more: too high</span>
          </p>
        </div>
        {nppYards.length === 0 ? (
          <p className="p-3 text-sm font-bold text-steel-400">No nail rolls logged for this week yet.</p>
        ) : (
          <>
            {nppYards.map((yard) => (
              <div key={yard.location.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-steel-100 p-3">
                <div>
                  <p className="font-black uppercase">{yard.location.name}</p>
                  <p className="text-xs font-bold text-steel-500">
                    {yard.crew} repairer{yard.crew === 1 ? "" : "s"} · {wholeNumber(yard.nails)} nails · {wholeNumber(yard.pallets)} pallets
                  </p>
                </div>
                {yard.npp === null ? (
                  <span className="text-steel-400">—</span>
                ) : (
                  <div className="flex items-center gap-2.5">
                    <div className="h-2.5 w-36 overflow-hidden rounded-full bg-steel-100">
                      <div
                        className={classNames("h-full rounded-full", nppToneBar[nppTone(yard.npp, nppGoal, nppHigh)])}
                        style={{ width: `${Math.min(100, (yard.npp / 24) * 100)}%` }}
                      />
                    </div>
                    <span className={classNames("min-w-[52px] text-right text-xl font-black", nppToneText[nppTone(yard.npp, nppGoal, nppHigh)])}>
                      {yard.npp.toFixed(1)}
                    </span>
                    <span className={classNames("rounded-full px-2.5 py-0.5 text-[11px] font-black uppercase", nppToneChip[nppTone(yard.npp, nppGoal, nppHigh)])}>
                      {nppToneLabel[nppTone(yard.npp, nppGoal, nppHigh)]}
                    </span>
                  </div>
                )}
              </div>
            ))}
            {nppTotal.npp !== null && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t-2 border-steel-900 bg-workshop-100 p-3 font-black">
                <span>
                  EVERYONE — {wholeNumber(nppTotal.nails)} nails · {wholeNumber(nppTotal.pallets)} pallets
                </span>
                <span className={nppToneText[nppTone(nppTotal.npp, nppGoal, nppHigh)]}>{nppTotal.npp.toFixed(1)} per pallet</span>
              </div>
            )}
          </>
        )}
      </div>

      {/* A yard can receive production without hosting a card: everyone who
          worked there has their main yard elsewhere, so their card sits under
          that one. Without this the yard would vanish from the grid entirely
          even though its pallets are counted everywhere else. (Hidden while a
          search is active — the search is about one person's cards.) */}
      {!searchActive && locations
        .filter((location) => !sortedCrew.some((row) => row.employee.locationId === location.id))
        .map((location) => ({
          location,
          visitors: sortedCrew
            .filter((row) => (row.perYardQty.get(location.id) ?? 0) !== 0)
            .map((row) => ({ name: row.employee.name, quantity: row.perYardQty.get(location.id) ?? 0, homeYard: row.employee.locationId }))
        }))
        .filter((entry) => entry.visitors.length > 0)
        .sort((a, b) => yardRank(a.location.id) - yardRank(b.location.id))
        .map(({ location, visitors }) => (
          <div key={`visiting-${location.id}`}>
            <div className="mt-2 flex flex-wrap items-baseline justify-between gap-2 border-b-2 border-workshop-500 pb-1">
              <h3 className="text-xl font-black uppercase tracking-wide text-steel-900">{location.name}</h3>
              <span className="text-sm font-black text-steel-500">
                {visitors.length} {visitors.length === 1 ? "repairer" : "repairers"} ·{" "}
                {wholeNumber(visitors.reduce((total, visitor) => total + visitor.quantity, 0))} pallets
              </span>
            </div>
            <div className="mt-2 grid gap-1 rounded border border-steel-100 bg-white p-3">
              {visitors.map((visitor) => (
                <p key={visitor.name} className="flex flex-wrap items-center justify-between gap-2 text-sm font-bold text-steel-700">
                  <span>
                    {visitor.name} · {wholeNumber(visitor.quantity)} pallets here
                  </span>
                  <span className="text-xs font-black uppercase tracking-wide text-steel-400">
                    full week on their card under {locations.find((item) => item.id === visitor.homeYard)?.name ?? visitor.homeYard}
                  </span>
                </p>
              ))}
            </div>
          </div>
        ))}

      {/* What the week's supplies cost. Admin-only: it's all money, and
          managers can open this screen. Counts and box figures sit with the
          cost rather than in a second place, so the boss reads one panel. */}
      {showSupplyCost && (
        <div className="rounded border border-steel-100 bg-white p-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div className="flex items-center text-sm font-black uppercase tracking-wide text-steel-900">
              Supplies spend
              <SupplyPriceEditor supplyTypes={supplyTypes} />
            </div>
            <p className="text-xs font-bold text-steel-500">
              Week of {formatDayHeader(selectedWeek)}
              {searchActive || yardFilter !== "all" ? " · matching the cards below" : ""}
            </p>
          </div>

          <div className="mt-3 grid gap-2 sm:grid-cols-3">
            {spend.lines.map(({ supply, units, cost, boxes, pieces }) => (
              <div key={supply.id} className="rounded border border-steel-100 bg-steel-50 p-3">
                <p className="text-xs font-black uppercase tracking-wide text-steel-500">{supply.name}</p>
                <p className="mt-1 text-2xl font-black text-steel-900">{currency(cost)}</p>
                <p className="text-sm font-bold text-steel-700">
                  {wholeNumber(units)} {units === 1 ? supply.unit : `${supply.unit}s`}
                </p>
                {pieces != null && (
                  <p className="text-xs font-bold text-steel-500">
                    {wholeNumber(pieces)} {supply.pieceUnit ? `${supply.pieceUnit}s` : "pieces"}
                  </p>
                )}
                {boxes != null && (
                  <p className="text-xs font-bold text-steel-500">
                    {/* Two decimals, because a third of a box matters when
                        you're deciding whether to reorder. */}
                    {/* 2 blades out of a 500-box is 0.004 — trimmed to "0"
                        that reads as none used, sitting right under "2
                        blades". Anything above nothing shows as at least
                        0.01. */}
                    {boxes > 0 && boxes < 0.01 ? "<0.01" : boxes.toFixed(2).replace(/\.?0+$/, "")}{" "}
                    {boxes === 1 ? "box" : "boxes"}
                    <span className="text-steel-400"> · {wholeNumber(supply.unitsPerBox ?? 0)} per box</span>
                  </p>
                )}
              </div>
            ))}
          </div>

          {/* The tax tiles only exist while some supply actually carries tax.
              With nothing taxable the panel ends in one clean total. */}
          {spend.anyTaxable ? (
            <div className="mt-2 grid gap-2 sm:grid-cols-3">
              <div className="rounded border border-steel-100 bg-steel-50 p-3">
                <p className="text-xs font-black uppercase tracking-wide text-steel-500">Subtotal</p>
                <p className="mt-1 text-2xl font-black text-steel-900">{currency(spend.subtotal)}</p>
                <p className="text-xs font-bold text-steel-500">before tax</p>
              </div>
              <div className="rounded border border-steel-200 bg-white p-3">
                <p className="text-xs font-black uppercase tracking-wide text-steel-500">
                  Skill saw sales tax {(supplySalesTaxRate * 100).toFixed(2).replace(/\.?0+$/, "")}%
                </p>
                <p className="mt-1 text-2xl font-black text-steel-900">{currency(spend.tax)}</p>
                <p className="text-xs font-bold text-steel-500">
                  {spend.taxedCost > 0 ? `on ${currency(spend.taxedCost)} of blades` : "no skill saw blades this week"}
                </p>
              </div>
              <div className="rounded border border-workshop-500 bg-workshop-100 p-3">
                <p className="text-xs font-black uppercase tracking-wide text-workshop-700">Total with tax</p>
                <p className="mt-1 text-2xl font-black text-workshop-700">{currency(spend.total)}</p>
                <p className="text-xs font-bold text-workshop-700/70">subtotal + tax</p>
              </div>
            </div>
          ) : (
            <div className="mt-2 grid gap-2 sm:grid-cols-3">
              <div className="rounded border border-workshop-500 bg-workshop-100 p-3 sm:col-start-3">
                <p className="text-xs font-black uppercase tracking-wide text-workshop-700">Week total</p>
                <p className="mt-1 text-2xl font-black text-workshop-700">{currency(spend.total)}</p>
                <p className="text-xs font-bold text-workshop-700/70">no sales tax on supplies</p>
              </div>
            </div>
          )}

          <div className="mt-2 grid gap-2 sm:grid-cols-3">
            <div className="rounded border border-steel-200 bg-white p-3">
              <p className="text-xs font-black uppercase tracking-wide text-steel-500">Supply cost per pallet</p>
              <p className="mt-1 text-2xl font-black text-steel-900">{spend.supplyPerPallet == null ? "—" : `$${spend.supplyPerPallet.toFixed(3)}`}</p>
              <p className="text-xs font-bold text-steel-500">{currency(spend.total)} ÷ {wholeNumber(spend.pallets)} pallets</p>
            </div>
            <div className="rounded border border-steel-200 bg-white p-3">
              <p className="text-xs font-black uppercase tracking-wide text-steel-500">Repair pay per pallet</p>
              <p className="mt-1 text-2xl font-black text-steel-900">{spend.pallets > 0 ? `$${(spend.labor / spend.pallets).toFixed(3)}` : "—"}</p>
              <p className="text-xs font-bold text-steel-500">{currency(spend.labor)} ÷ {wholeNumber(spend.pallets)} pallets</p>
            </div>
            <div className="rounded border border-[#2a6b40] bg-[#e8f1ea] p-3">
              <p className="text-xs font-black uppercase tracking-wide text-[#2a6b40]">Repair expense per pallet</p>
              <p className="mt-1 text-2xl font-black text-[#2a6b40]">{spend.repairPerPallet == null ? "—" : `$${spend.repairPerPallet.toFixed(3)}`}</p>
              <p className="text-xs font-bold text-[#2a6b40]/70">supplies + repair pay</p>
            </div>
          </div>
        </div>
      )}

      {/* Bonuses load themselves; the button is only there to pull fresh hours
          if someone's AMG punches changed since the page opened. */}
      {visibleCrew.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-3 rounded border border-steel-100 bg-white p-3">
          <div>
            <p className="text-sm font-black uppercase tracking-wide text-steel-900">Weekly bonus</p>
            <p className="text-xs font-bold text-steel-500">
              AMG total gross paid less the pallet earnings for the week. Never below $0.
            </p>
          </div>
          <button
            type="button"
            disabled={bonusBusy}
            className="touch-target rounded bg-workshop-500 px-4 py-2 text-sm font-black uppercase tracking-wide text-white transition-colors hover:bg-workshop-700 disabled:opacity-60"
            onClick={() => refreshBonuses(visibleCrew.map((row) => row.employee.id))}
          >
            {bonusBusy ? "Pulling AMG hours…" : "Refresh bonuses"}
          </button>
        </div>
      )}

      {visibleCrew.map(({ employee, employeeEntries, employeeReport, yardsWorked, yardByDay, perYardQty }, crewIndex) => {
        // The crew is already ordered Fontana, Mesa, Citrus, so a yard heading
        // goes above the first card of each run.
        const startsYard = crewIndex === 0 || visibleCrew[crewIndex - 1].employee.locationId !== employee.locationId;
        const yardLabel = locations.find((location) => location.id === employee.locationId)?.name ?? employee.locationId;
        // Counted from the entries worked at this yard rather than from the
        // cards sitting under it, so someone who covered a second yard adds to
        // that yard's number even though their card lives under their main one.
        const yardCrew = visibleCrew.filter((row) => (row.perYardQty.get(employee.locationId) ?? 0) !== 0);
        const yardQuantity = visibleCrew.reduce((total, row) => total + (row.perYardQty.get(employee.locationId) ?? 0), 0);
        // Everything attached to each phase this week: the photos taken on the
        // phase itself in the Daily Grid, plus any count sheets linked to the
        // repairer's entries. Count sheets carry no phase, so they are placed by
        // upload time (before 9 = P1, 9–12:30 = P2, 12:30+ = P3).
        //
        // Both sources matter: showing only count sheets hid phase photos that
        // had already been taken, and showing only phase photos hides the sheets
        // uploaded from the counter. A phase counts as done if it has either (or
        // was bypassed); finishing Phase 3 also marks Phases 1 & 2 complete.
        return (
          <Fragment key={employee.id}>
            {startsYard && (
              <div className="mt-2 flex flex-wrap items-baseline justify-between gap-2 border-b-2 border-workshop-500 pb-1 first:mt-0">
                <h3 className="text-xl font-black uppercase tracking-wide text-steel-900">{yardLabel}</h3>
                <span className="text-sm font-black text-steel-500">
                  {yardCrew.length} {yardCrew.length === 1 ? "repairer" : "repairers"} · {wholeNumber(yardQuantity)} pallets
                </span>
              </div>
            )}
          <div className="overflow-hidden rounded border border-steel-100 bg-white text-steel-900">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-steel-100 bg-steel-50 p-3">
              <button type="button" className="flex items-center gap-3 text-left" onClick={() => onSelectEmployee(employee.id)}>
                <Avatar employee={employee} size="lg" />
                <div>
                  <h3 className="text-xl font-black">{employee.name}</h3>
                  {/* Every yard worked this week, most-worked first, so a
                      split week is obvious from the card header. */}
                  <p className="text-sm text-steel-500">
                    {(yardsWorked.length > 0 ? yardsWorked : [employee.locationId])
                      .map((id) => locations.find((location) => location.id === id)?.name ?? id)
                      .join(", ")} · {employee.shift}
                  </p>
                  {/* A split week shows what each yard got, so the combined
                      weekly figure never hides where the pallets came from. */}
                  {yardsWorked.length > 1 && (
                    <p className="mt-1 flex flex-wrap gap-1.5">
                      {yardsWorked.map((id) => (
                        <span key={id} className="rounded-full bg-steel-100 px-2 py-0.5 text-xs font-black text-steel-700">
                          {locations.find((location) => location.id === id)?.name ?? id} {wholeNumber(perYardQty.get(id) ?? 0)}
                        </span>
                      ))}
                    </p>
                  )}
                </div>
              </button>
              {/* Two-up on phones: four of these side by side squeezes the
                  dollar figures onto two lines. */}
              {/* min-h keeps all four the same height whether the bonus box is
                  showing its spinner or a figure, so the card doesn't jump when
                  the AMG hours land. */}
              {(() => {
                const npp = nppByPerson.get(employee.id);
                const hasNpp = npp != null && npp.npp !== null;
                return (
              <div className={classNames("grid grid-cols-2 gap-2 text-center text-sm", hasNpp ? "md:grid-cols-5" : "md:grid-cols-4")}>
                <strong className="flex min-h-[42px] items-center justify-center rounded bg-safety-400 px-3 py-2">{wholeNumber(employeeReport.summary.quantity)} qty</strong>
                <strong className="flex min-h-[42px] items-center justify-center rounded bg-safety-400 px-3 py-2">{currency(employeeReport.summary.piecePay)}</strong>
                <strong className="flex min-h-[42px] items-center justify-center rounded bg-safety-400 px-3 py-2">{currency(employeeReport.summary.totalPay)} total</strong>
                {/* Same figure as the Weekly Bonus row below, carried up here so
                    a bonus is visible without scrolling the grid. Darker than
                    the others because it's money on top of the pay beside it. */}
                {(() => {
                  const state = amgRowData[employee.id];
                  const bonus = state?.sheet ? calculateWeeklyBonus(employeeReport.summary.totalPay, state.sheet) : null;
                  const box = "flex min-h-[42px] items-center justify-center gap-2 rounded px-3 py-2";
                  if (state?.loading || (!state && !bonus)) {
                    // 24px: below about that the seal turns to mush and stops
                    // reading as the logo at all.
                    return (
                      <strong className={classNames(box, "bg-steel-100 text-steel-500")}>
                        <LoadingSeal size={24} />
                        bonus
                      </strong>
                    );
                  }
                  if (!bonus) {
                    return <strong className={classNames(box, "bg-steel-100 text-steel-500")}>no bonus</strong>;
                  }
                  return (
                    <strong className={classNames(box, bonus.atFloor ? "bg-steel-100 text-steel-600" : "bg-workshop-500 text-white")}>
                      {currency(bonus.bonus)} bonus
                    </strong>
                  );
                })()}
                {/* This person's own nails-per-pallet for the shown week, so
                    the figure is visible right on their profile card. */}
                {hasNpp && (
                  <strong
                    className={classNames(
                      "flex min-h-[42px] items-center justify-center gap-1 rounded px-3 py-2",
                      nppToneChip[nppTone(npp.npp as number, nppGoal, nppHigh)]
                    )}
                    title={`${wholeNumber(npp.nails)} nails ÷ ${wholeNumber(npp.pallets)} pallets · goal ${nppGoal}`}
                  >
                    🔨 {(npp.npp as number).toFixed(1)} nails/pallet
                  </strong>
                )}
              </div>
                );
              })()}
              {/* Time card: upload a photo of the physical card for this week,
                  with thumbnails of the ones already on file. */}
              {(() => {
                const timeCards = employeeEntries.flatMap((entry) =>
                  (entry.timeCardPhotoUrls ?? []).map((url) => ({ url, entry }))
                );
                return (
                  <div className="flex w-full flex-wrap items-center gap-2">
                    <label
                      className={classNames(
                        "touch-target flex cursor-pointer items-center gap-2 rounded border border-steel-200 bg-white px-3 py-2 text-sm font-black text-steel-700 transition-colors hover:border-workshop-500 hover:text-workshop-700",
                        uploadingTimeCardFor === employee.id && "pointer-events-none opacity-60"
                      )}
                    >
                      {uploadingTimeCardFor === employee.id ? <Loader2 size={17} className="animate-spin" /> : <ImagePlus size={17} />}
                      {uploadingTimeCardFor === employee.id ? "Uploading…" : "Add time card"}
                      <input
                        type="file"
                        accept="image/*"
                        multiple
                        className="hidden"
                        onChange={(event) => {
                          const files = Array.from(event.target.files ?? []);
                          event.target.value = "";
                          void handleTimeCardUpload(employee.id, employeeEntries, files);
                        }}
                      />
                    </label>
                    {/* This person's own pallet-pay PDF for the shown week —
                        same report as the header button, scoped to them. */}
                    <button
                      type="button"
                      className="touch-target flex items-center gap-2 rounded border border-steel-200 bg-white px-3 py-2 text-sm font-black text-steel-700 transition-colors hover:border-workshop-500 hover:text-workshop-700"
                      onClick={() => exportPdf(employeeEntries, employee.name, amgSheetsById(), amgErrorsById())}
                    >
                      <Download size={17} />
                      Pay PDF
                    </button>
                    {/* This person's original AMG Timecard page for the shown
                        week — AMG's own paper, untouched. */}
                    <button
                      type="button"
                      disabled={timecardBusyFor === employee.id}
                      className="touch-target flex items-center gap-2 rounded border border-steel-200 bg-white px-3 py-2 text-sm font-black text-steel-700 transition-colors hover:border-workshop-500 hover:text-workshop-700 disabled:opacity-60"
                      onClick={() => void openTimecardPdf(employee)}
                    >
                      {timecardBusyFor === employee.id ? <Loader2 size={17} className="animate-spin" /> : <Clock size={17} />}
                      Time Card PDF
                    </button>
                    {timeCards.map(({ url, entry }, cardIndex) => (
                      <div key={url} className="relative">
                        <button
                          type="button"
                          title={`${employee.name} — time card`}
                          onClick={() =>
                            setLightbox({
                              photos: timeCards.map((card) => ({ url: card.url, label: `${employee.name} — Time card` })),
                              index: cardIndex
                            })
                          }
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={url}
                            alt={`${employee.name} time card`}
                            className="h-12 w-12 rounded border border-steel-200 object-cover transition-transform hover:scale-105"
                          />
                        </button>
                        <button
                          type="button"
                          aria-label="Remove time card photo"
                          title="Remove time card photo"
                          className="absolute -right-1.5 -top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-steel-900 text-white hover:bg-red-700"
                          onClick={() => removeTimeCardPhoto(entry, url)}
                        >
                          <X size={12} />
                        </button>
                      </div>
                    ))}
                    {/* The week by grade (#1, #2, Regular, Block…, custom types
                        too), from the same per-pallet figures as the grid. */}
                    {(() => {
                      const gradeRows = activePallets.map((pallet) => {
                        const weeklyQty = employeeEntries.reduce(
                          (total, entry) =>
                            total + entry.lines.reduce((lineTotal, line) => lineTotal + (getResolvedPalletTypeId(palletTypes, line.palletTypeId) === pallet.id ? line.quantity : 0), 0),
                          0
                        );
                        return { pallet, weeklyQty, weeklyAmount: weeklyQty * pallet.rate };
                      });
                      return (
                        <GradeTotals
                          rows={gradeRows}
                          totalQty={employeeReport.summary.quantity}
                          totalAmount={gradeRows.reduce((total, row) => total + row.weeklyAmount, 0)}
                          weekLabel={`${formatDayHeader(weekDays[0])} – ${formatDayHeader(weekDays[weekDays.length - 1])}`}
                        />
                      );
                    })()}
                  </div>
                );
              })()}
            </div>
            {/* Admins: what this person cost (pay + supplies) next to the
                product they made at sale price. */}
            {showSupplyCost && (() => {
              const groupMap = new Map<string, { label: string; color: string; qty: number }>();
              let rejects = 0;
              for (const entry of employeeEntries) {
                for (const line of entry.lines) {
                  const pallet = palletTypes.find((item) => item.id === getResolvedPalletTypeId(palletTypes, line.palletTypeId));
                  if (!pallet) continue;
                  const qty = Number(line.quantity || 0);
                  if (pallet.category === "QC Deductions") {
                    rejects += qty;
                    continue;
                  }
                  const label = gradeGroupLabel(pallet.description || pallet.code);
                  const group = groupMap.get(label) ?? { label, color: gradeColor(label) ?? "#64748b", qty: 0 };
                  group.qty += qty;
                  groupMap.set(label, group);
                }
              }
              const order = (label: string) => (GRADE_ORDER.includes(label) ? GRADE_ORDER.indexOf(label) : GRADE_ORDER.length);
              const groups = [...groupMap.values()].sort((a, b) => order(a.label) - order(b.label) || b.qty - a.qty);
              const grades = Array.from(
                new Set([
                  ...GRADE_ORDER,
                  ...palletTypes.filter((pallet) => pallet.active && pallet.category !== "QC Deductions").map((pallet) => gradeGroupLabel(pallet.description || pallet.code))
                ])
              );
              const amg = amgRowData[employee.id];
              const bonusInfo = amg?.sheet ? calculateWeeklyBonus(employeeReport.summary.totalPay, amg.sheet) : null;
              const supplyRows = supplyTypes
                .filter((supply) => supply.active)
                .map((supply) => {
                  const cost = supplyCostFor(employeeEntries, supply);
                  return { id: supply.id, name: supply.name, unit: supply.unit, qty: supplyCount(employeeEntries, supply.id), cost: supply.taxable ? cost * (1 + supplySalesTaxRate) : cost };
                });
              return (
                <div className="px-3 pb-3">
                  <CompanyValue
                    name={employee.name}
                    subtitle={`${(yardsWorked.length > 0 ? yardsWorked : [employee.locationId]).map((id) => locations.find((location) => location.id === id)?.name ?? id).join(", ")} · ${employee.shift} · Week of ${formatDayHeader(weekDays[0])} – ${formatDayHeader(weekDays[weekDays.length - 1])}`}
                    weekStart={weekDays[0]}
                    paid={{
                      piece: employeeReport.summary.piecePay,
                      makeup: Math.max(0, employeeReport.summary.totalPay - employeeReport.summary.piecePay),
                      bonus: bonusInfo ? bonusInfo.bonus : null
                    }}
                    supplies={supplyRows}
                    groups={groups}
                    rejects={rejects}
                    npp={nppByPerson.get(employee.id)?.npp ?? null}
                    nppGoal={nppGoal}
                    grades={grades}
                  />
                </div>
              );
            })()}
            <div className="overflow-x-auto">
              <table className="w-full min-w-[1120px] text-left text-xs">
                <thead>
                  <tr className="bg-steel-900 text-white">
                    <th className="p-2">Pallet Type</th>
                    {weekDays.map((day) => (
                      <th key={day} className="p-2 text-center">
                        {formatDayHeader(day)}
                        {/* The yard on every column: the one that day's work was
                            done at, or — on a day with no work — the yard they
                            are on, dimmed so the two read apart. */}
                        {(() => {
                          const worked = yardByDay.get(day) ?? [];
                          const ids = worked.length > 0 ? worked : [employee.locationId];
                          const label = ids
                            .map((id) => locations.find((location) => location.id === id)?.name ?? id)
                            .join(" / ");
                          return (
                            <span
                              className={classNames(
                                "mt-0.5 block text-[10px] font-black uppercase tracking-wide",
                                worked.length > 0 ? "text-safety-400" : "text-white/35"
                              )}
                            >
                              {label}
                            </span>
                          );
                        })()}
                      </th>
                    ))}
                    <th className="bg-safety-400 p-2 text-center text-steel-900">Weekly Qty</th>
                    <th className="bg-safety-400 p-2 text-center text-steel-900">Weekly $</th>
                  </tr>
                </thead>
                <tbody>
                  {activePallets
                    .map((pallet) => {
                      const dayCells = weekDays.map((day) => {
                        const quantity = employeeEntries
                          .filter((entry) => entry.date === day)
                          .reduce((total, entry) => total + entry.lines.reduce((lineTotal, line) => lineTotal + (getResolvedPalletTypeId(palletTypes, line.palletTypeId) === pallet.id ? line.quantity : 0), 0), 0);
                        return { day, quantity, amount: quantity * pallet.rate };
                      });
                      return {
                        pallet,
                        dayCells,
                        weeklyQty: dayCells.reduce((total, cell) => total + cell.quantity, 0),
                        weeklyAmount: dayCells.reduce((total, cell) => total + cell.amount, 0)
                      };
                    })
                    // Only the pallets this repairer actually made this week. A
                    // row of zeros for every product the yard offers buries the
                    // few lines that carry real numbers. QC Deductions always
                    // stays, so a clean week reads as an explicit zero rather
                    // than a missing row.
                    .filter((row) => row.weeklyQty !== 0 || row.pallet.category === "QC Deductions")
                    .map(({ pallet, dayCells, weeklyQty, weeklyAmount }) => {
                    return (
                      <tr key={pallet.id} className="border-t border-steel-100 even:bg-steel-50">
                        <td className="p-2">
                          <strong className="block">{pallet.code}</strong>
                          <span className="text-steel-500">{pallet.description}</span>
                        </td>
                        {dayCells.map((cell) => {
                          const isEditing =
                            editCell !== null &&
                            editCell.employeeId === employee.id &&
                            editCell.palletId === pallet.id &&
                            editCell.day === cell.day;
                          // Only days with a saved entry can be edited — a blank
                          // day has no record (hours, yard, phases) to write to.
                          const editable = employeeEntries.some((entry) => entry.date === cell.day);
                          return (
                            <td key={cell.day} className={classNames("text-center", isEditing ? "p-1" : "p-2")}>
                              {isEditing ? (
                                <input
                                  autoFocus
                                  type="number"
                                  inputMode="numeric"
                                  min={0}
                                  className="w-16 rounded border-2 border-workshop-500 p-1 text-center text-sm font-black"
                                  value={editValue}
                                  onChange={(event) => setEditValue(event.target.value)}
                                  onFocus={(event) => event.target.select()}
                                  onBlur={() => {
                                    if (cancelEditRef.current) {
                                      cancelEditRef.current = false;
                                      setEditCell(null);
                                      return;
                                    }
                                    commitCellEdit(employeeEntries, pallet, cell.day);
                                  }}
                                  onKeyDown={(event) => {
                                    if (event.key === "Enter") event.currentTarget.blur();
                                    if (event.key === "Escape") {
                                      cancelEditRef.current = true;
                                      event.currentTarget.blur();
                                    }
                                  }}
                                />
                              ) : (
                                <div
                                  className={classNames(editable && "cursor-cell rounded transition-colors hover:bg-safety-400/20")}
                                  title={editable ? "Double-click to edit" : undefined}
                                  onDoubleClick={() => {
                                    if (!editable) return;
                                    cancelEditRef.current = false;
                                    setEditValue(String(cell.quantity));
                                    setEditCell({ employeeId: employee.id, palletId: pallet.id, day: cell.day });
                                  }}
                                >
                                  {/* A day with none of this pallet is left blank —
                                      "0 / $0.00" in most cells makes the days they
                                      did make it harder to pick out. */}
                                  {cell.quantity === 0 ? (
                                    <span className="block text-steel-300">—</span>
                                  ) : (
                                    <>
                                      <span className="block font-black">{wholeNumber(cell.quantity)}</span>
                                      <span className={classNames("block", cell.amount < 0 ? "text-red-700" : "text-steel-500")}>{currency(cell.amount)}</span>
                                    </>
                                  )}
                                </div>
                              )}
                            </td>
                          );
                        })}
                        <td className="bg-workshop-100 p-2 text-center font-black">{wholeNumber(weeklyQty)}</td>
                        <td className="bg-workshop-100 p-2 text-center font-black">{currency(weeklyAmount)}</td>
                      </tr>
                    );
                  })}
                  <tr className="border-t-2 border-steel-900 bg-workshop-100 font-black">
                    <td className="p-2">Daily Totals</td>
                    {weekDays.map((day) => {
                      const dayEntries = employeeEntries.filter((entry) => entry.date === day);
                      const dayReport = buildReport(dayEntries, palletTypes, employees, locations, settings);
                      // A day with no production and no pay reads as blank, so
                      // the days actually worked stand out.
                      const worked = dayReport.summary.quantity !== 0 || dayReport.summary.totalPay !== 0;
                      return (
                        <td key={day} className="p-0 text-center">
                          {worked ? (
                            // Opens that day's phase breakdown with its photos.
                            <button
                              type="button"
                              className="w-full cursor-pointer p-2 transition-colors hover:bg-workshop-200"
                              title={`See ${formatDayHeader(day)} phases for ${employee.name}`}
                              onClick={() => setDayDetail({ employeeId: employee.id, employeeName: employee.name, date: day })}
                            >
                              <span className="block">{wholeNumber(dayReport.summary.quantity)}</span>
                              <span className="block">{currency(dayReport.summary.totalPay)}</span>
                            </button>
                          ) : (
                            <span className="block p-2 font-normal text-steel-400">—</span>
                          )}
                        </td>
                      );
                    })}
                    <td className="p-2 text-center">{wholeNumber(employeeReport.summary.quantity)}</td>
                    <td className="p-2 text-center">{currency(employeeReport.summary.totalPay)}</td>
                  </tr>
                  {/* Weekly bonus, sitting directly under Daily Totals: this
                      week's AMG total gross paid less the pallet earnings for the week. Only shown once the hours have been
                      pulled, so it never displays a figure it can't stand up. */}
                  {(() => {
                      const state = amgRowData[employee.id];
                      if (!state) return null;
                      if (state.loading) {
                        return (
                          <tr className="bg-steel-50 text-steel-500">
                            <td colSpan={weekDays.length + 3} className="p-2 text-xs font-bold">
                              <span className="flex items-center gap-2">
                                <LoadingSeal size={22} /> Pulling AMG hours for the bonus…
                              </span>
                            </td>
                          </tr>
                        );
                      }
                      const bonus = state.sheet ? calculateWeeklyBonus(employeeReport.summary.totalPay, state.sheet) : null;
                      if (!bonus) {
                        // Say why there's no bonus rather than showing $0.00,
                        // which would read as "earned nothing" instead of
                        // "couldn't be worked out".
                        return (
                          <tr className="bg-steel-50">
                            <td colSpan={weekDays.length + 3} className="p-2 text-xs font-bold text-steel-500">
                              No bonus —{" "}
                              {state.error
                                ? state.error
                                : state.sheet
                                  ? "AMG has no wage rate on file for this week."
                                  : "AMG has no hours for this week."}
                            </td>
                          </tr>
                        );
                      }
                      return (
                        <tr className={classNames("font-black", bonus.atFloor ? "bg-steel-100 text-steel-600" : "bg-workshop-500 text-white")}>
                          <td colSpan={weekDays.length + 1} className="p-2 uppercase tracking-wide">
                            Weekly Bonus
                            {bonus.atFloor && (
                              <span className="ml-2 text-xs font-bold normal-case tracking-normal">
                                pallets came in {currency(Math.abs(bonus.difference))} over the AMG total gross paid — bonus is $0
                              </span>
                            )}
                          </td>
                          <td className="p-2 text-center" />
                          <td className="p-2 text-center text-base">{currency(bonus.bonus)}</td>
                        </tr>
                      );
                    })()}
                  {/* Supplies this repairer went through. Counts show for
                      everyone; the money column is admin-only, since managers
                      can open this screen too. */}
                  {(() => {
                    const active = supplyTypes.filter((supply) => supply.active);
                    if (active.length === 0) return null;
                    // Always shown, even at zero. Hiding the block when nothing
                    // was logged made "none used" look identical to "the
                    // manager forgot" — and left an admin with no way to tell
                    // either from the feature simply not being there.
                    return (
                      <>
                        <tr className="border-t-2 border-steel-900 bg-steel-50">
                          <td colSpan={weekDays.length + 3} className="p-2 text-[11px] font-black uppercase tracking-wide text-steel-500">
                            Supplies
                            {showSupplyCost && <SupplyPriceEditor supplyTypes={supplyTypes} />}
                          </td>
                        </tr>
                        {active.map((supply) => {
                          const weekQty = supplyCount(employeeEntries, supply.id);
                          const weekCost = supplyCostFor(employeeEntries, supply);
                          // This week's price (changes start on a Monday).
                          const weekPrice = supplyPriceOn(supply, weekDays[0]);
                          return (
                            <tr key={supply.id} className="border-t border-steel-100">
                              <td className="p-2">
                                <span className="block font-black">{supply.name}</span>
                                <span className="block text-[11px] font-black uppercase tracking-wide text-steel-400">
                                  {showSupplyCost && weekPrice != null ? `${currency(weekPrice)} per ${supply.unit}` : `per ${supply.unit}`}
                                </span>
                              </td>
                              {weekDays.map((day) => {
                                const dayQty = supplyCount(
                                  employeeEntries.filter((entry) => entry.date === day),
                                  supply.id
                                );
                                const isEditing =
                                  editSupplyCell !== null &&
                                  editSupplyCell.employeeId === employee.id &&
                                  editSupplyCell.supplyId === supply.id &&
                                  editSupplyCell.day === day;
                                // Same rule as the pallet cells: only days with
                                // a saved entry can be edited.
                                const editable = employeeEntries.some((entry) => entry.date === day);
                                return (
                                  <td key={day} className={classNames("text-center", isEditing ? "p-1" : "p-2")}>
                                    {isEditing ? (
                                      <input
                                        autoFocus
                                        type="number"
                                        inputMode="numeric"
                                        min={0}
                                        className="w-16 rounded border-2 border-workshop-500 p-1 text-center text-sm font-black"
                                        value={editValue}
                                        onChange={(event) => setEditValue(event.target.value)}
                                        onFocus={(event) => event.target.select()}
                                        onBlur={() => {
                                          if (cancelEditRef.current) {
                                            cancelEditRef.current = false;
                                            setEditSupplyCell(null);
                                            return;
                                          }
                                          commitSupplyCellEdit(employeeEntries, supply.id, day);
                                        }}
                                        onKeyDown={(event) => {
                                          if (event.key === "Enter") event.currentTarget.blur();
                                          if (event.key === "Escape") {
                                            cancelEditRef.current = true;
                                            event.currentTarget.blur();
                                          }
                                        }}
                                      />
                                    ) : (
                                      <div
                                        className={classNames(editable && "cursor-cell rounded transition-colors hover:bg-safety-400/20")}
                                        title={editable ? "Double-click to edit" : undefined}
                                        onDoubleClick={() => {
                                          if (!editable) return;
                                          cancelEditRef.current = false;
                                          setEditValue(String(dayQty));
                                          setEditSupplyCell({ employeeId: employee.id, supplyId: supply.id, day });
                                        }}
                                      >
                                        {dayQty === 0 ? (
                                          <span className="block text-steel-300">—</span>
                                        ) : (
                                          <>
                                            <span className="block font-black">{wholeNumber(dayQty)}</span>
                                            {showSupplyCost && weekPrice != null && (
                                              <span className="block text-steel-500">{currency(dayQty * (supplyPriceOn(supply, day) ?? 0))}</span>
                                            )}
                                          </>
                                        )}
                                      </div>
                                    )}
                                  </td>
                                );
                              })}
                              <td className="bg-workshop-100 p-2 text-center font-black">{wholeNumber(weekQty)}</td>
                              <td className="bg-workshop-100 p-2 text-center font-black">
                                {showSupplyCost && weekPrice != null ? currency(weekCost) : "—"}
                              </td>
                            </tr>
                          );
                        })}
                        {showSupplyCost && (
                          <tr className="border-t border-steel-200 bg-steel-50 font-black">
                            <td className="p-2">Supplies cost</td>
                            {weekDays.map((day) => {
                              const dayEntries = employeeEntries.filter((entry) => entry.date === day);
                              const dayCost = active.reduce(
                                (total, supply) => total + supplyCostFor(dayEntries, supply),
                                0
                              );
                              return (
                                <td key={day} className="p-2 text-center">
                                  {dayCost === 0 ? <span className="block font-normal text-steel-300">—</span> : currency(dayCost)}
                                </td>
                              );
                            })}
                            <td className="bg-workshop-100 p-2 text-center">
                              {wholeNumber(active.reduce((total, supply) => total + supplyCount(employeeEntries, supply.id), 0))}
                            </td>
                            <td className="bg-workshop-100 p-2 text-center">
                              {currency(active.reduce((total, supply) => total + supplyCostFor(employeeEntries, supply), 0))}
                            </td>
                          </tr>
                        )}
                      </>
                    );
                  })()}
                  {/* Hidden AMG drop-down: live hours from the AMG time clock,
                      revealed on demand right under the Daily Totals. */}
                  <tr className="border-t border-steel-200">
                    <td colSpan={weekDays.length + 3} className="p-0">
                      <button
                        type="button"
                        className="flex w-full items-center gap-1.5 px-2 py-1.5 text-[11px] font-black uppercase tracking-wide text-steel-400 transition-colors hover:bg-steel-50 hover:text-workshop-700"
                        onClick={() => toggleAmgRow(employee.id)}
                      >
                        <Clock size={13} />
                        AMG
                        <ChevronDown size={13} className={classNames("transition-transform", amgRowOpen[employee.id] && "rotate-180")} />
                      </button>
                    </td>
                  </tr>
                  {amgRowOpen[employee.id] &&
                    (() => {
                      const state = amgRowData[employee.id];
                      if (!state || state.loading) {
                        return (
                          <tr className="bg-steel-50 text-steel-500">
                            <td colSpan={weekDays.length + 3} className="p-2">
                              <span className="flex items-center gap-2"><LoadingSeal size={22} /> Pulling live hours from AMG…</span>
                            </td>
                          </tr>
                        );
                      }
                      if (state.error || !state.sheet) {
                        return (
                          <tr className="bg-steel-50 text-steel-500">
                            <td colSpan={weekDays.length + 3} className="p-2">{state.error ?? "AMG didn't answer — try again."}</td>
                          </tr>
                        );
                      }
                      // The drop-down shows the timecard laid out exactly like
                      // AMG's paper: same columns, WORK/BRK/LUNCH rows, bold
                      // day-summary lines, totals and wage underneath.
                      const sheet = state.sheet;
                      const seg2 = (value: number) => (Number.isInteger(value) ? String(value) : String(Math.round(value * 100) / 100));
                      const usDay = (iso: string) => {
                        const [yy, mm, dd] = iso.split("-").map(Number);
                        return `${mm}/${dd}/${yy}`;
                      };
                      const dow = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString("en-US", { weekday: "short" });
                      const headCell = "border border-steel-900 px-1.5 py-1 text-center font-black";
                      const cell = "border border-steel-400 px-1.5 py-0.5 text-right";
                      const cellL = "border border-steel-400 px-1.5 py-0.5 text-left";
                      const sumCell = "border border-steel-400 bg-steel-200 px-1.5 py-0.5 text-right font-black";
                      return (
                        <tr>
                          <td colSpan={weekDays.length + 3} className="bg-white p-3">
                            <div className="overflow-x-auto">
                              <div className="min-w-[820px] font-sans text-[11px] text-steel-900">
                                <div className="mb-1 flex items-baseline justify-between">
                                  <p className="font-black">Job :  {sheet.jobLabel || "—"}</p>
                                  <p className="text-steel-500">Live from AMG · updates as the week goes on</p>
                                </div>
                                <p className="mb-2">
                                  <span className="mr-8 font-black">Code</span>
                                  <span className="font-black">Name</span>
                                  <br />
                                  <span className="mr-6">{sheet.code}</span>
                                  <span>{sheet.name}</span>
                                </p>
                                <table className="w-full border-collapse">
                                  <thead>
                                    <tr>
                                      {["Date", "Day", "Cat", "Start", "Stop", "Job", "Hours", "REG", "OT1", "OT2", "Unpaid", "Total", "Amount"].map((label) => (
                                        <th key={label} className={headCell}>{label}</th>
                                      ))}
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {sheet.days.map((day) => (
                                      <Fragment key={day.date}>
                                        {day.absent ? (
                                          <tr>
                                            <td className={cellL}>Absent  {usDay(day.date)}</td>
                                            <td className={cellL}>{dow(day.date)}</td>
                                            <td className={cellL} />
                                            <td className={cell} />
                                            <td className={cell} />
                                            <td className={cell} />
                                            {[0, 0, 0, 0, 0, 0, 0].map((zero, index) => (
                                              <td key={index} className={cell}>{zero}</td>
                                            ))}
                                          </tr>
                                        ) : (
                                          day.segments.map((segment, index) => (
                                            <tr key={`${day.date}-${index}`}>
                                              <td className={cellL}>{index === 0 ? usDay(day.date) : ""}</td>
                                              <td className={cellL}>{index === 0 ? dow(day.date) : ""}</td>
                                              <td className={cellL}>{segment.cat}</td>
                                              <td className={cell}>{segment.start}</td>
                                              <td className={cell}>{segment.stop}</td>
                                              <td className={cell}>{segment.job}</td>
                                              <td className={cell}>{seg2(segment.hours)}</td>
                                              <td className={cell}>{seg2(segment.reg)}</td>
                                              <td className={cell}>{seg2(segment.ot1)}</td>
                                              <td className={cell}>{seg2(segment.ot2)}</td>
                                              <td className={cell}>{seg2(segment.unpaid)}</td>
                                              <td className={cell}>{seg2(segment.total)}</td>
                                              <td className={cell}>0</td>
                                            </tr>
                                          ))
                                        )}
                                        <tr>
                                          <td className={classNames(sumCell, "text-left")}>{usDay(day.date)}</td>
                                          <td className={classNames(sumCell, "text-left")}>{dow(day.date)}</td>
                                          <td className={sumCell} />
                                          <td className={sumCell} />
                                          <td className={sumCell} />
                                          <td className={sumCell} />
                                          <td className={sumCell}>{day.summary.hours.toFixed(2)}</td>
                                          <td className={sumCell}>{day.summary.reg.toFixed(2)}</td>
                                          <td className={sumCell}>{day.summary.ot1.toFixed(2)}</td>
                                          <td className={sumCell}>{day.summary.ot2.toFixed(2)}</td>
                                          <td className={sumCell}>{day.summary.unpaid.toFixed(2)}</td>
                                          <td className={sumCell}>{day.summary.total.toFixed(2)}</td>
                                          <td className={sumCell}>0.00</td>
                                        </tr>
                                      </Fragment>
                                    ))}
                                  </tbody>
                                </table>
                                <div className="mt-2 flex flex-wrap items-start justify-between gap-2">
                                  <p className="font-black">Job :  {sheet.jobLabel || "—"}</p>
                                  <table className="border-collapse text-right">
                                    <tbody>
                                      <tr>
                                        {["Hours", "REG", "OT1", "OT2", "Unpaid", "Total", "Amount"].map((label) => (
                                          <td key={label} className="px-3 text-steel-500">{label}</td>
                                        ))}
                                      </tr>
                                      <tr className="font-black">
                                        <td className="px-3">{sheet.totals.hours.toFixed(2)}</td>
                                        <td className="px-3">{sheet.totals.reg.toFixed(2)}</td>
                                        <td className="px-3">{sheet.totals.ot1.toFixed(2)}</td>
                                        <td className="px-3">{sheet.totals.ot2.toFixed(2)}</td>
                                        <td className="px-3">{sheet.totals.unpaid.toFixed(2)}</td>
                                        <td className="px-3">{sheet.totals.total.toFixed(2)}</td>
                                        <td className="px-3">0.00</td>
                                      </tr>
                                    </tbody>
                                  </table>
                                </div>
                                {sheet.wage && (
                                  <div className="mt-1 text-right">
                                    <p>
                                      Wage (REG-{seg2(sheet.wage.rate)}) (OT1-{seg2(sheet.wage.ot1Rate)}) (OT2-{seg2(sheet.wage.ot2Rate)})
                                      <span className="ml-6">{sheet.wage.regPay.toFixed(2)}</span>
                                      <span className="ml-6">{sheet.wage.ot1Pay.toFixed(2)}</span>
                                      <span className="ml-6">{sheet.wage.gross.toFixed(2)}</span>
                                    </p>
                                    <p className="font-black">Total Gross Paid <span className="ml-4">{sheet.wage.gross.toFixed(2)}</span></p>
                                  </div>
                                )}
                              </div>
                            </div>
                          </td>
                        </tr>
                      );
                    })()}
                </tbody>
              </table>
            </div>
            {/*
              Per-entry "Entry History" table removed from the Production Grid per request.
              (The full Entry History — with view/edit/delete — still lives in its own section.)
              To bring it back here, uncomment this block:

              <div className="border-t border-steel-100 p-3">
                <EntryHistory
                  compact
                  entries={employeeEntries}
                  countSheets={countSheets}
                  employees={employees}
                  locations={locations}
                  palletTypes={palletTypes}
                  settings={settings}
                  onEditEntry={onEditEntry}
                  onViewEntry={onViewEntry}
                  onDeleteEntry={onDeleteEntry}
                  onSelectEmployee={onSelectEmployee}
                />
              </div>
            */}
          </div>
          </Fragment>
        );
      })}

      {gridEntries.length === 0 && (
        <div className="rounded border border-steel-100 bg-white p-5 text-center font-bold text-steel-500">
          No production entries found for this week.
        </div>
      )}

      {gridEntries.length > 0 && searchActive && visibleCrew.length === 0 && (
        <div className="rounded border border-steel-100 bg-white p-5 text-center font-bold text-steel-500">
          No repairer matching “{searchQuery.trim()}” this week.
        </div>
      )}

      <div className="rounded border border-steel-100 bg-white p-4 text-steel-900">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h3 className="text-lg font-black">Count Sheet Photos</h3>
            <p className="text-sm font-bold text-steel-500">{rangeSheets.length} count sheet{rangeSheets.length === 1 ? "" : "s"} · {rangePhotos.length} photo{rangePhotos.length === 1 ? "" : "s"} in range</p>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <Label title="Date" icon={<CalendarDays size={16} />}>
              <CalendarField
                allowClear
                align="right"
                value={{ mode: photoFrom && photoTo && photoFrom !== photoTo ? "range" : "day", start: photoFrom, end: photoTo || photoFrom }}
                onChange={(selection) => {
                  if (selection.mode === "day") {
                    setPhotoFrom(selection.start);
                    setPhotoTo(selection.start);
                  } else {
                    setPhotoFrom(selection.start);
                    setPhotoTo(selection.end);
                  }
                }}
              />
            </Label>
          </div>
        </div>
        {rangePhotos.length === 0 ? (
          <p className="mt-3 text-sm font-bold text-steel-500">No count sheet photos in this date range.</p>
        ) : (
          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-6">
            {rangePhotos.map(({ photo, sheet }, photoIndex) => (
              <button
                key={photo.id}
                type="button"
                className="block overflow-hidden rounded border border-steel-100 text-left"
                onClick={() =>
                  setLightbox({
                    photos: rangePhotos.map((item) => ({
                      url: item.photo.url,
                      label: `${photoLocationName(item.sheet.locationId)} · ${item.sheet.shift} · ${item.sheet.date}`
                    })),
                    index: photoIndex
                  })
                }
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={photo.url} alt={photo.fileName} className="h-28 w-full bg-steel-50 object-cover" />
                <span className="block truncate bg-steel-50 px-2 py-1 text-xs font-bold">{photoLocationName(sheet.locationId)} · {sheet.shift} · {sheet.date}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {dayDetail && (
        <DayPhaseDetail
          employeeName={dayDetail.employeeName}
          date={dayDetail.date}
          entries={weekEntries.filter((entry) => entry.employeeId === dayDetail.employeeId && entry.date === dayDetail.date)}
          countSheets={countSheets}
          palletTypes={palletTypes}
          onClose={() => setDayDetail(null)}
          onOpenPhoto={(photos, index) => setLightbox({ photos, index })}
        />
      )}

      {/* Result of an AMG Timecard upload: who was filed automatically, plus
          a one-time picker for anyone whose AMG name didn't match the roster.
          A pick is remembered on the person, so next week files itself. */}
      {amgUploadResult && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-steel-900/70 p-4" onClick={() => setAmgUploadResult(null)}>
          <div className="max-h-[85vh] w-full max-w-lg overflow-y-auto rounded-lg bg-white p-5 text-steel-900 shadow-2xl" onClick={(event) => event.stopPropagation()}>
            <h3 className="text-lg font-black">AMG time cards filed — {amgUploadResult.rangeLabel}</h3>
            <p className="mt-1 text-sm text-steel-500">
              Each person&apos;s original AMG page is saved to their card for this week. Re-uploading the same week replaces it.
            </p>
            {amgUploadResult.matched.length > 0 && (
              <ul className="mt-3 grid gap-1 text-sm">
                {amgUploadResult.matched.map((row) => (
                  <li key={row.code} className="flex items-center justify-between gap-2 rounded bg-steel-50 px-3 py-1.5">
                    <span className="font-bold">{row.amgName}</span>
                    <span className="text-steel-500">→ {row.person}</span>
                  </li>
                ))}
              </ul>
            )}
            {amgUploadResult.unmatched.length > 0 && (
              <div className="mt-4">
                <p className="text-sm font-black text-safety-700">Who are these? Match them once:</p>
                <ul className="mt-2 grid gap-2">
                  {amgUploadResult.unmatched.map((row) => (
                    <li key={row.code} className="flex flex-wrap items-center gap-2">
                      <span className="min-w-0 flex-1 truncate text-sm font-bold">
                        {row.amgName} <span className="text-steel-400">({row.code})</span>
                      </span>
                      <select
                        className="field max-w-[220px]"
                        value={amgUploadResult.picks[row.code] ?? ""}
                        onChange={(event) =>
                          setAmgUploadResult((current) =>
                            current ? { ...current, picks: { ...current.picks, [row.code]: event.target.value } } : current
                          )
                        }
                      >
                        <option value="">— Skip —</option>
                        {[...employees]
                          .sort((a, b) => a.name.localeCompare(b.name))
                          .map((employee) => (
                            <option key={employee.id} value={employee.id}>
                              {employee.name}
                            </option>
                          ))}
                      </select>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                className="touch-target rounded bg-workshop-500 px-5 py-2 font-black text-white"
                onClick={() => {
                  for (const [code, employeeId] of Object.entries(amgUploadResult.picks)) {
                    if (employeeId) onUpdateEmployee(employeeId, { timeclockCode: code });
                  }
                  setAmgUploadResult(null);
                }}
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {lightbox && (
        <PhotoLightbox
          photos={lightbox.photos}
          index={lightbox.index}
          onClose={() => setLightbox(null)}
          onIndexChange={(index) => setLightbox((current) => (current ? { ...current, index } : current))}
        />
      )}
    </div>
  );
}

// One day's phase breakdown for a repairer, opened from their Daily Totals row.
// Shows each phase's status, pallets and photos for that day only — the strip on
// the card covers the whole week, which is no help when checking whether a
// particular morning was signed off.
function DayPhaseDetail({ employeeName, date, entries, countSheets, palletTypes, onClose, onOpenPhoto }: {
  employeeName: string;
  date: string;
  entries: DailyEntry[];
  countSheets: CountSheet[];
  palletTypes: PalletType[];
  onClose: () => void;
  onOpenPhoto: (photos: { url: string; label: string }[], index: number) => void;
}) {
  const view = buildPhaseView(entries, countSheets, palletTypes);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const dayLabel = new Date(`${date}T12:00:00`).toLocaleDateString(undefined, {
    weekday: "long",
    month: "short",
    day: "numeric"
  });

  return (
    <div className="fixed inset-0 z-50 grid place-items-end bg-steel-900/70 p-0 sm:place-items-center sm:p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`${employeeName} — ${dayLabel}`}
        className="max-h-[92vh] w-full overflow-y-auto rounded-t bg-white p-4 text-steel-900 shadow-panel sm:max-w-2xl sm:rounded"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="mb-3 flex items-start justify-between gap-3 border-b border-steel-100 pb-3">
          <div className="min-w-0">
            <h3 className="truncate text-xl font-black">{employeeName}</h3>
            <p className="text-sm font-bold text-steel-500">{dayLabel}</p>
          </div>
          <button
            type="button"
            aria-label="Close"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-steel-100 text-steel-900 transition-colors hover:bg-steel-200"
            onClick={onClose}
          >
            <X size={22} />
          </button>
        </div>

        {entries.length === 0 ? (
          <p className="text-sm font-bold text-steel-500">Nothing was entered for this day.</p>
        ) : (
          <div className="grid gap-3">
            {view.phases.slice(0, PHASE_COUNT).map((phase, index) => {
              const photos = view.photos[index];
              const done = view.isDone(index);
              const lightboxPhotos = photos.map((url, photoIndex) => ({
                url,
                label: `${employeeName} · ${dayLabel} · Phase ${index + 1}${photos.length > 1 ? ` (${photoIndex + 1} of ${photos.length})` : ""}`
              }));
              return (
                <div key={index} className={classNames("rounded border p-3", done ? "border-workshop-200 bg-workshop-50" : "border-steel-200 bg-steel-50")}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="text-base font-black">Phase {index + 1}</span>
                      <span className="ml-2 text-xs font-bold text-steel-500">{PHASE_TIMES[index]}</span>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="text-sm font-black text-steel-900">{wholeNumber(phase.amount ?? 0)} pallets</span>
                      <span className={classNames("flex items-center gap-1 text-xs font-black", done ? "text-workshop-700" : "text-steel-400")}>
                        {done ? (<><CheckCircle2 size={14} /> Complete</>) : "Pending"}
                      </span>
                    </div>
                  </div>
                  {phase.bypassed && <p className="mt-1 text-xs font-black text-steel-500">Marked bypassed</p>}
                  {photos.length > 0 ? (
                    <div className="mt-2 flex flex-wrap gap-2">
                      {photos.map((url, photoIndex) => (
                        <button
                          key={photoIndex}
                          type="button"
                          className="block"
                          aria-label={`Open Phase ${index + 1} photo`}
                          onClick={() => onOpenPhoto(lightboxPhotos, photoIndex)}
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={url} alt={`Phase ${index + 1} photo`} className="h-20 w-20 rounded border border-steel-200 object-cover" />
                        </button>
                      ))}
                    </div>
                  ) : (
                    <p className="mt-2 text-xs font-bold text-steel-400">
                      {done ? "Covered by Phase 3" : "No photo or count sheet for this phase"}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

// Full-screen count-sheet viewer. Opens over the page instead of navigating to
// a new tab, so a supervisor checking a sheet keeps their place in the grid.
// Closes on Escape, the X, or a click on the backdrop.
function PhotoLightbox({ photos, index, onClose, onIndexChange }: {
  photos: { url: string; label: string }[];
  index: number;
  onClose: () => void;
  onIndexChange: (index: number) => void;
}) {
  const photo = photos[index];

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
      if (event.key === "ArrowRight" && index < photos.length - 1) onIndexChange(index + 1);
      if (event.key === "ArrowLeft" && index > 0) onIndexChange(index - 1);
    }
    window.addEventListener("keydown", onKey);
    // Stop the page behind the overlay from scrolling while it is open.
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = previousOverflow;
    };
  }, [index, photos.length, onClose, onIndexChange]);

  if (!photo) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={photo.label}
      className="fixed inset-0 z-[60] flex flex-col bg-steel-900/90 p-3 sm:p-6"
      onClick={onClose}
    >
      <div className="flex shrink-0 items-center justify-between gap-3 pb-3 text-white">
        <span className="min-w-0 truncate text-sm font-black sm:text-base">
          {photo.label}
          {photos.length > 1 && <span className="ml-2 font-bold text-white/60">{index + 1} of {photos.length}</span>}
        </span>
        <div className="flex shrink-0 items-center gap-2">
          {/* Sometimes a sheet needs to sit open in its own tab next to the
              grid; the viewer alone can't do that. */}
          <button
            type="button"
            className="touch-target flex items-center gap-2 rounded-full bg-white/15 px-4 text-sm font-black text-white transition-colors hover:bg-white/30"
            onClick={() => void openImageInNewTab(photo.url)}
          >
            <ExternalLink size={18} />
            <span className="hidden sm:inline">Open in new tab</span>
          </button>
          <button
            type="button"
            aria-label="Close"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white/15 text-white transition-colors hover:bg-white/30"
            onClick={onClose}
          >
            <X size={22} />
          </button>
        </div>
      </div>
      {/* Clicks on the sheet itself must not close it — only the backdrop. */}
      <div className="flex min-h-0 flex-1 items-center justify-center" onClick={(event) => event.stopPropagation()}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={photo.url} alt={photo.label} className="max-h-full max-w-full rounded object-contain" />
      </div>
      {photos.length > 1 && (
        <div className="flex shrink-0 items-center justify-center gap-3 pt-3" onClick={(event) => event.stopPropagation()}>
          <button type="button" disabled={index === 0} className="touch-target rounded bg-white/15 px-4 py-2 font-black text-white disabled:opacity-30" onClick={() => onIndexChange(index - 1)}>
            Previous
          </button>
          <button type="button" disabled={index === photos.length - 1} className="touch-target rounded bg-white/15 px-4 py-2 font-black text-white disabled:opacity-30" onClick={() => onIndexChange(index + 1)}>
            Next
          </button>
        </div>
      )}
    </div>
  );
}

function EntryHistory({
  entries,
  countSheets = [],
  employees,
  locations,
  palletTypes,
  settings,
  compact,
  onEditEntry,
  onViewEntry,
  onDeleteEntry,
  onSelectEmployee
}: {
  entries: DailyEntry[];
  countSheets?: CountSheet[];
  employees: Employee[];
  locations: Location[];
  palletTypes: PalletType[];
  settings: PayrollSettings;
  compact?: boolean;
  onEditEntry: (entry: DailyEntry) => void;
  onViewEntry: (entry: DailyEntry) => void;
  onDeleteEntry: (id: string) => void;
  onSelectEmployee: (employeeId: string) => void;
}) {
  const [search, setSearch] = useState("");
  const [sortKey, setSortKey] = useState<"date" | "employee" | "location" | "shift">("date");
  const [viewerSheets, setViewerSheets] = useState<CountSheet[]>([]);
  const [viewerPhotoIndex, setViewerPhotoIndex] = useState(0);
  const filtered = entries
    .filter((entry) => {
      const employee = employees.find((item) => item.id === entry.employeeId)?.name ?? "";
      const location = locations.find((item) => item.id === entry.locationId)?.name ?? "";
      const query = search.toLowerCase();
      return `${entry.date} ${employee} ${location} ${entry.shift} ${entry.notes ?? ""}`.toLowerCase().includes(query);
    })
    .sort((a, b) => {
      if (sortKey === "employee") return (employees.find((item) => item.id === a.employeeId)?.name ?? "").localeCompare(employees.find((item) => item.id === b.employeeId)?.name ?? "");
      if (sortKey === "location") return (locations.find((item) => item.id === a.locationId)?.name ?? "").localeCompare(locations.find((item) => item.id === b.locationId)?.name ?? "");
      if (sortKey === "shift") return a.shift.localeCompare(b.shift);
      // Dates in chronological order — earliest at the top (Mon→Fri, top to
      // bottom) — with same-day entries ordered by when they were entered.
      return a.date.localeCompare(b.date) || (a.createdAt ?? "").localeCompare(b.createdAt ?? "");
    });

  return (
    <div className="grid gap-3">
      {!compact && (
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h3 className="text-xl font-black">Entry History</h3>
            <p className="text-sm text-steel-500">Open, edit, review, or delete saved production entries.</p>
          </div>
          <div className="grid gap-2 sm:grid-cols-[220px_180px]">
            <Label title="Search" icon={<Search size={17} />}>
              <input className="field" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search entries" />
            </Label>
            <Label title="Sort" icon={<Filter size={17} />}>
              <select className="field" value={sortKey} onChange={(event) => setSortKey(event.target.value as "date" | "employee" | "location" | "shift")}>
                <option value="date">Date</option>
                <option value="employee">Employee</option>
                <option value="location">Location</option>
                <option value="shift">Shift</option>
              </select>
            </Label>
          </div>
        </div>
      )}
      <div className="overflow-hidden rounded border border-steel-100 bg-white text-steel-900">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[860px] text-left text-sm">
            <thead className="bg-steel-900 text-white">
              <tr>
                <th className="p-3">Date</th>
                <th className="p-3">Repairer</th>
                <th className="p-3">Location</th>
                <th className="p-3">Shift</th>
                <th className="p-3">Qty</th>
                <th className="p-3">Piece Pay</th>
                <th className="p-3">Make-up</th>
                <th className="p-3">Total</th>
                <th className="p-3">Count Sheets</th>
                <th className="p-3">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((entry) => {
                const employee = employees.find((item) => item.id === entry.employeeId);
                const calc = calculateEntry(entry, palletTypes, settings);
                const linkedSheets = getLinkedCountSheets(countSheets, entry);
                return (
                  <tr key={entry.id} className="border-t border-steel-100 even:bg-steel-50">
                    <td className="p-3 font-bold">
                      <span className="block">{formatEntryDate(entry.date)}</span>
                      {entry.updatedAt && <span className="block text-xs font-bold text-steel-500">Modified {new Date(entry.updatedAt).toLocaleString()}</span>}
                    </td>
                    <td className="p-3">
                      <button type="button" className="flex items-center gap-2 font-black text-workshop-700" onClick={() => onSelectEmployee(entry.employeeId)}>
                        <Avatar employee={employee} />
                        {employee?.name ?? entry.employeeId}
                      </button>
                    </td>
                    <td className="p-3">{locations.find((item) => item.id === entry.locationId)?.name ?? entry.locationId}</td>
                    <td className="p-3">{entry.shift}</td>
                    <td className="p-3">{wholeNumber(calc.quantity)}</td>
                    <td className="p-3">{currency(calc.pieceEarnings)}</td>
                    <td className="p-3">{currency(calc.additionalOwed)}</td>
                    <td className="p-3 font-black">{currency(calc.totalPay)}</td>
                    <td className="p-3">
                      {linkedSheets.length > 0 ? (
                        (() => {
                          const linkedPhotos = linkedSheets.flatMap((sheet) => sheet.photos);
                          return (
                            <button
                              type="button"
                              className="flex items-center gap-2"
                              onClick={() => {
                                setViewerSheets(linkedSheets);
                                setViewerPhotoIndex(0);
                              }}
                            >
                              {linkedPhotos[0] ? (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img src={linkedPhotos[0].url} alt="Count sheet" className="h-12 w-12 shrink-0 rounded border border-steel-200 object-cover" />
                              ) : (
                                <Camera size={18} className="text-workshop-700" />
                              )}
                              <span className="text-xs font-black text-workshop-700">
                                {linkedPhotos.length || linkedSheets.length} photo{(linkedPhotos.length || linkedSheets.length) === 1 ? "" : "s"}
                              </span>
                            </button>
                          );
                        })()
                      ) : (
                        <span className="rounded bg-steel-200 px-2 py-1 text-xs font-black text-steel-700">Missing</span>
                      )}
                    </td>
                    <td className="p-3">
                      <div className="flex gap-2">
                        <IconButton label={`View entry ${entry.date}`} icon={<Eye size={18} />} onClick={() => onViewEntry(entry)} />
                        <IconButton label={`Edit entry ${entry.date}`} icon={<Edit2 size={18} />} onClick={() => onEditEntry(entry)} />
                        <IconButton label={`Delete entry ${entry.date}`} icon={<Trash2 size={18} />} danger onClick={() => onDeleteEntry(entry.id)} />
                      </div>
                    </td>
                  </tr>
                );
              })}
              {filtered.length === 0 && (
                <tr>
                  <td className="p-4 text-center font-bold text-steel-500" colSpan={10}>No saved entries found.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
      {viewerSheets.length > 0 && (
        <CountSheetViewer
          sheets={viewerSheets}
          photoIndex={viewerPhotoIndex}
          setPhotoIndex={setViewerPhotoIndex}
          locations={locations}
          linkedEntries={entries.filter((entry) => viewerSheets.some((sheet) => entry.date === sheet.date && entry.locationId === sheet.locationId && entry.shift === sheet.shift))}
          roleMode="counter"
          onClose={() => setViewerSheets([])}
          onUpdate={() => undefined}
        />
      )}
    </div>
  );
}

function Settings({
  darkMode,
  status,
  activeTab,
  setActiveTab,
  palletTypes,
  entries,
  employees,
  locations,
  shifts,
  settings,
  onCreatePallet,
  onUpdatePallet,
  onDeletePallet,
  onFixMisdatedEntries,
  onCreateEmployee,
  onUpdateEmployee,
  onDeleteEmployee,
  onLocationsChange,
  onShiftsChange,
  onSettingsChange
}: {
  darkMode: boolean;
  status: string;
  activeTab: AdminTab;
  setActiveTab: (tab: AdminTab) => void;
  palletTypes: PalletType[];
  entries: DailyEntry[];
  employees: Employee[];
  locations: Location[];
  shifts: Shift[];
  settings: PayrollSettings;
  onCreatePallet: (palletType: Omit<PalletType, "id">) => Promise<string | void>;
  onUpdatePallet: (id: string, patch: Partial<PalletType>) => Promise<string | void>;
  onDeletePallet: (id: string) => void | Promise<void>;
  onFixMisdatedEntries: () => Promise<number>;
  onCreateEmployee: (employee: Omit<Employee, "id">) => void | boolean | Promise<void | boolean>;
  onUpdateEmployee: (id: string, patch: Partial<Employee>) => void | boolean | Promise<void | boolean>;
  onDeleteEmployee: (id: string) => void | Promise<void>;
  onLocationsChange: (locations: Location[]) => void;
  onShiftsChange: (shifts: Shift[]) => void;
  onSettingsChange: (settings: PayrollSettings) => void;
}) {
  return (
    <div className="grid gap-5">
      <div>
        <h2 className="text-2xl font-black">Admin Management</h2>
        <p className={classNames("text-sm", darkMode ? "text-steel-100" : "text-steel-500")}>{status}</p>
      </div>
      <div className="grid gap-2 sm:grid-cols-4">
        <AdminTabButton label="Settings" active={activeTab === "settings"} onClick={() => setActiveTab("settings")} />
        <AdminTabButton label="Pallet Types" active={activeTab === "pallets"} onClick={() => setActiveTab("pallets")} />
        <AdminTabButton label="Repairers" active={activeTab === "employees"} onClick={() => setActiveTab("employees")} />
        <AdminTabButton label="Locations / Shifts" active={activeTab === "locations"} onClick={() => setActiveTab("locations")} />
      </div>
      {activeTab === "settings" && (
        <>
          <PayrollSettingsAdmin settings={settings} onSettingsChange={onSettingsChange} />
          <MisdatedEntriesRepair entries={entries} employees={employees} palletTypes={palletTypes} onFix={onFixMisdatedEntries} />
        </>
      )}
      {activeTab === "pallets" && <PalletAdmin palletTypes={palletTypes} entries={entries} onCreate={onCreatePallet} onUpdate={onUpdatePallet} onDelete={onDeletePallet} />}
      {activeTab === "employees" && <EmployeeAdmin employees={employees} locations={locations} shifts={shifts} onCreate={onCreateEmployee} onUpdate={onUpdateEmployee} onDelete={onDeleteEmployee} />}
      {activeTab === "locations" && <LocationShiftAdmin locations={locations} shifts={shifts} onLocationsChange={onLocationsChange} onShiftsChange={onShiftsChange} />}
    </div>
  );
}

// Admin repair for the date-rollover bug: lists entries whose saved date is the
// UTC (next-day) date of when they were keyed and re-stamps them onto the real
// local date. Preview first — nothing changes until the button is confirmed.
function MisdatedEntriesRepair({
  entries,
  employees,
  palletTypes,
  onFix
}: {
  entries: DailyEntry[];
  employees: Employee[];
  palletTypes: PalletType[];
  onFix: () => Promise<number>;
}) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const misdated = findMisdatedEntries(entries);
  const employeeName = (id: string) => employees.find((employee) => employee.id === id)?.name ?? id;
  const netQuantity = (entry: DailyEntry) =>
    (entry.lines ?? []).reduce((total, line) => {
      const palletType = findPalletType(palletTypes, line.palletTypeId);
      if (palletType?.category === "QC Deductions") return total - Number(line.quantity || 0);
      return total + Number(line.quantity || 0);
    }, 0);

  async function runFix() {
    if (!window.confirm(`Write the corrected date into storage for ${misdated.length} entr${misdated.length === 1 ? "y" : "ies"}?`)) return;
    setBusy(true);
    try {
      const fixed = await onFix();
      setMessage(`${fixed} entr${fixed === 1 ? "y" : "ies"} saved with the correct date.`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-lg border border-steel-200 bg-white p-4">
      <h3 className="text-lg font-black text-steel-900">Misdated Entries</h3>
      <p className="text-sm font-bold text-steel-500">
        Entries keyed after 5 PM before the July 29 date fix were stored with the next day&apos;s date. <span className="font-black text-workshop-700">Every total in the app already counts these on the correct day</span> — the list below is only to write the fix back into storage so exports and other tools see it too. Deliberately back-dated entries are not touched.
      </p>
      {message && <p className="mt-2 text-sm font-black text-workshop-700">{message}</p>}
      {misdated.length === 0 ? (
        !message && <p className="mt-2 text-sm font-black text-workshop-700">No misdated entries detected.</p>
      ) : (
        <>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[560px] text-left text-sm">
              <thead>
                <tr className="border-b border-steel-200 text-xs font-black uppercase text-steel-500">
                  <th className="py-1 pr-3">Repairer</th>
                  <th className="py-1 pr-3">Stored as</th>
                  <th className="py-1 pr-3">Counted on</th>
                  <th className="py-1 pr-3">Pallets</th>
                  <th className="py-1">Impact</th>
                </tr>
              </thead>
              <tbody>
                {misdated.map((entry) => (
                  <tr key={entry.id} className="border-b border-steel-100 font-bold text-steel-900">
                    <td className="py-1.5 pr-3">{employeeName(entry.employeeId)}</td>
                    <td className="py-1.5 pr-3">{entry.dateCorrectedFrom}</td>
                    <td className="py-1.5 pr-3 text-workshop-700">{entry.date}</td>
                    <td className="py-1.5 pr-3 tabular-nums">{wholeNumber(netQuantity(entry))}</td>
                    <td className="py-1.5 text-xs text-steel-500">
                      {getWeekKey(entry.dateCorrectedFrom!) !== getWeekKey(entry.date) ? "Was falling in the next week" : "Was falling on the next day"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <button type="button" disabled={busy} className="touch-target mt-3 rounded bg-workshop-500 px-4 py-2 font-black text-white disabled:opacity-50" onClick={runFix}>
            {busy ? "Fixing…" : `Fix ${misdated.length} entr${misdated.length === 1 ? "y" : "ies"}`}
          </button>
        </>
      )}
    </div>
  );
}

function PayrollSettingsAdmin({ settings, onSettingsChange }: { settings: PayrollSettings; onSettingsChange: (settings: PayrollSettings) => void }) {
  const [minimumWageInput, setMinimumWageInput] = useState(settings.minimumWage.toFixed(2));
  const [dailyGoalInput, setDailyGoalInput] = useState(String(settings.dailyProductionGoal));
  const [nailsGoalInput, setNailsGoalInput] = useState(String(settings.nailsPerPalletGoal ?? 18));
  const [nailsHighInput, setNailsHighInput] = useState(String(settings.nailsPerPalletHigh ?? 19));
  const [message, setMessage] = useState(`Current California Minimum Wage: ${currency(settings.minimumWage)}/hr`);
  const [error, setError] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const makeupOn = settings.minimumWageMakeupEnabled === true;

  useEffect(() => {
    setMinimumWageInput(settings.minimumWage.toFixed(2));
    setDailyGoalInput(String(settings.dailyProductionGoal));
    setNailsGoalInput(String(settings.nailsPerPalletGoal ?? 18));
    setNailsHighInput(String(settings.nailsPerPalletHigh ?? 19));
  }, [settings.dailyProductionGoal, settings.minimumWage, settings.nailsPerPalletGoal, settings.nailsPerPalletHigh]);

  function saveNailsSettings() {
    const goal = Number(nailsGoalInput);
    const high = Number(nailsHighInput);
    if (!nailsGoalInput.trim() || Number.isNaN(goal) || goal <= 0) {
      setError("Nails goal must be a number above zero.");
      return;
    }
    if (!nailsHighInput.trim() || Number.isNaN(high) || high <= goal) {
      setError("The too-high mark must be a number above the goal.");
      return;
    }
    setError("");
    const next = { ...settings, nailsPerPalletGoal: goal, nailsPerPalletHigh: high };
    onSettingsChange(next);
    setMessage(`Nails per pallet saved: ${goal} or less is good, ${high} or more is too high.`);
  }

  function saveSettings() {
    const parsed = Number(minimumWageInput);
    const parsedGoal = Number(dailyGoalInput);

    if (!minimumWageInput.trim() || Number.isNaN(parsed)) {
      setError("Enter a valid numeric dollar amount.");
      return;
    }

    if (parsed < 0) {
      setError("Minimum wage cannot be negative.");
      return;
    }

    if (!dailyGoalInput.trim() || Number.isNaN(parsedGoal) || parsedGoal < 0) {
      setError("Daily production goal must be a non-negative number.");
      return;
    }

    setIsSaving(true);
    setError("");
    const nextSettings = {
      ...settings,
      minimumWage: Number(parsed.toFixed(2)),
      dailyProductionGoal: Math.round(parsedGoal)
    };
    onSettingsChange(nextSettings);
    setMessage(`Settings saved. Minimum wage ${currency(nextSettings.minimumWage)}/hr; daily goal ${wholeNumber(nextSettings.dailyProductionGoal)} pallets.`);
    window.setTimeout(() => setIsSaving(false), 150);
  }

  return (
    <div className="grid gap-4">
      <SaveNotice message={message} error={error} />
      <div className="rounded border border-steel-100 bg-white p-4 text-steel-900">
        <div className="grid gap-3 md:grid-cols-[1fr_220px_220px_auto] md:items-end">
          <div>
            <h3 className="text-xl font-black">Payroll Compliance</h3>
            <p className="mt-1 text-sm text-steel-500">This value is used for make-up pay, compliance pay, payroll reports, dashboard totals, and CSV exports.</p>
          </div>
          <Label title="California Minimum Wage" icon={<FileSpreadsheet size={17} />}>
            <input
              className="field"
              inputMode="decimal"
              min="0"
              step="0.01"
              type="number"
              value={minimumWageInput}
              onChange={(event) => {
                setMinimumWageInput(event.target.value);
                setError("");
              }}
            />
          </Label>
          <Label title="Daily Production Goal" icon={<BarChart3 size={17} />}>
            <input
              className="field"
              inputMode="numeric"
              min="0"
              step="1"
              type="number"
              value={dailyGoalInput}
              onChange={(event) => {
                setDailyGoalInput(event.target.value);
                setError("");
              }}
            />
          </Label>
          <button type="button" disabled={isSaving} className="touch-target flex items-center justify-center gap-2 rounded bg-workshop-500 px-4 py-2 font-black text-white disabled:bg-steel-500" onClick={saveSettings}>
            <Save size={19} />
            {isSaving ? "Saving..." : "Save"}
          </button>
        </div>
      </div>
      {/* Nails-per-pallet bands for the Production Grid tracker: at or under
          the goal is good (green), at or over the high mark is too high (red),
          anything between is watch (orange). */}
      <div className="rounded border border-steel-100 bg-white p-4 text-steel-900">
        <div className="grid gap-3 md:grid-cols-[1fr_220px_220px_auto] md:items-end">
          <div>
            <h3 className="text-xl font-black">Nails Per Pallet Goal</h3>
            <p className="mt-1 text-sm text-steel-500">
              Drives the Production Grid tracker: at or under the goal shows green, at or over the too-high mark shows red, in between shows orange.
            </p>
          </div>
          <Label title="Goal (good at or under)" icon={<BarChart3 size={17} />}>
            <input
              className="field"
              inputMode="decimal"
              min="1"
              step="0.1"
              type="number"
              value={nailsGoalInput}
              onChange={(event) => {
                setNailsGoalInput(event.target.value);
                setError("");
              }}
            />
          </Label>
          <Label title="Too high (red at or over)" icon={<BarChart3 size={17} />}>
            <input
              className="field"
              inputMode="decimal"
              min="1"
              step="0.1"
              type="number"
              value={nailsHighInput}
              onChange={(event) => {
                setNailsHighInput(event.target.value);
                setError("");
              }}
            />
          </Label>
          <button type="button" className="touch-target flex items-center justify-center gap-2 rounded bg-workshop-500 px-4 py-2 font-black text-white" onClick={saveNailsSettings}>
            <Save size={19} />
            Save
          </button>
        </div>
      </div>
      {/* Master switch for make-up pay. Takes effect the moment it's clicked —
          no Save needed — and recalculates every screen and export. */}
      <div className="rounded border border-steel-100 bg-white p-4 text-steel-900">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-xl font-black">Minimum-Wage Make-Up Pay</h3>
            <p className="mt-1 text-sm text-steel-500">
              {makeupOn
                ? "ON — anyone whose piece pay falls under minimum wage for their hours is topped up."
                : "OFF — everyone is paid straight piece rate. No make-up or overtime top-up is added."}
            </p>
          </div>
          <button
            type="button"
            className={classNames(
              "touch-target rounded px-5 py-2 font-black text-white",
              makeupOn ? "bg-emerald-600" : "bg-steel-500"
            )}
            onClick={() => {
              const next = { ...settings, minimumWageMakeupEnabled: !makeupOn };
              onSettingsChange(next);
              setMessage(
                next.minimumWageMakeupEnabled
                  ? "Make-up pay turned ON. Pay now tops up to minimum wage."
                  : "Make-up pay turned OFF. Pay is straight piece rate."
              );
            }}
          >
            {makeupOn ? "ON — click to turn off" : "OFF — click to turn on"}
          </button>
        </div>
      </div>
    </div>
  );
}

function PalletAdmin({
  palletTypes,
  entries,
  onCreate,
  onUpdate,
  onDelete,
}: {
  palletTypes: PalletType[];
  entries: DailyEntry[];
  onCreate: (palletType: Omit<PalletType, "id">) => Promise<string | void>;
  onUpdate: (id: string, patch: Partial<PalletType>) => Promise<string | void>;
  onDelete: (id: string) => void | Promise<void>;
}) {
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<"All" | PalletCategory>("All");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Omit<PalletType, "id">>(emptyPallet);
  const [editDraft, setEditDraft] = useState<PalletType | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [message, setMessage] = useState("Ready.");
  const [error, setError] = useState("");

  const filtered = palletTypes.filter((pallet) => {
    const query = search.toLowerCase();
    return (categoryFilter === "All" || pallet.category === categoryFilter) && `${pallet.code} ${pallet.description} ${pallet.category}`.toLowerCase().includes(query);
  });

  function reset() {
    setDraft(emptyPallet);
    setEditingId(null);
  }

  function edit(pallet: PalletType) {
    setEditingId(pallet.id);
    setEditDraft({ ...pallet });
    setMessage(`Editing ${pallet.code}.`);
    setError("");
  }

  async function save() {
    const clean = { ...draft, code: draft.code.trim(), description: draft.description.trim(), rate: Number(draft.rate) };
    if (!clean.code) return;
    // Snapshot the draft object we're saving. If the admin starts typing the next
    // pallet during the save round-trip, the draft becomes a different object, so
    // we leave their typing alone instead of clearing it.
    const savedDraft = draft;
    setIsSaving(true);
    setError("");
    try {
      const note = await onCreate(clean);
      setMessage(note ? `${clean.code} added. ${note}` : `${clean.code} added — it shows in every yard.`);
      setDraft((current) => (current === savedDraft ? emptyPallet : current));
      setEditingId(null);
    } catch (caught) {
      setError(caught instanceof Error && caught.message ? `${clean.code} was NOT added: ${caught.message}` : "Could not save pallet type. Try again.");
    } finally {
      setIsSaving(false);
    }
  }

  async function saveEdit() {
    if (!editDraft) return;
    const clean = {
      ...editDraft,
      code: editDraft.code.trim(),
      description: editDraft.description.trim(),
      rate: Number(editDraft.rate)
    };
    if (!clean.code) {
      setError("Pallet name is required.");
      return;
    }

    setIsSaving(true);
    setError("");
    try {
      const note = await onUpdate(clean.id, clean);
      setMessage(note ? `${clean.code} saved. ${note}` : `${clean.code} saved.`);
      setEditDraft(null);
      setEditingId(null);
    } catch (caught) {
      setError(caught instanceof Error && caught.message ? `${clean.code} was NOT saved: ${caught.message}` : "Could not save pallet changes. Try again.");
    } finally {
      setIsSaving(false);
    }
  }

  async function deletePallet(pallet: PalletType) {
    // A pallet type with production recorded on it can NEVER be deleted — the
    // stored pallets would orphan (pay $0, vanish from the tracker) exactly
    // like the old custom-pallet bug. Deactivating hides it from the entry
    // screens while keeping every historical number priced.
    const usage = entries.reduce(
      (total, entry) =>
        total +
        (entry.lines ?? []).reduce(
          (sum, line) => sum + (getResolvedPalletTypeId(palletTypes, line.palletTypeId) === pallet.id ? line.quantity : 0),
          0
        ),
      0
    );
    if (usage > 0) {
      window.alert(
        `${pallet.code} - ${pallet.description} has ${wholeNumber(usage)} pallets recorded on it, so it can't be deleted — those numbers would lose their rate. Set it to Inactive instead: it disappears from the entry screens and history stays paid.`
      );
      return;
    }
    if (!window.confirm(`Delete ${pallet.code} - ${pallet.description}? No production references it.`)) {
      return;
    }

    setIsSaving(true);
    setError("");
    try {
      await Promise.resolve(onDelete(pallet.id));
      setMessage(`${pallet.code} deleted.`);
    } catch {
      setError("Could not delete pallet type. Try again.");
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <div className="grid gap-4">
      <SaveNotice message={message} error={error} />

      <div className="grid gap-3 md:grid-cols-[1fr_1fr_160px_auto]">
        <Label title="Pallet Name" icon={<Factory size={17} />}>
          <input className="field" value={draft.code} onChange={(event) => setDraft((current) => ({ ...current, code: event.target.value }))} placeholder="1 STACKER" />
        </Label>
        <Label title="Description" icon={<FileSpreadsheet size={17} />}>
          <input className="field" value={draft.description} onChange={(event) => setDraft((current) => ({ ...current, description: event.target.value }))} placeholder="BLOCK" />
        </Label>
        <Label title="Rate" icon={<FileSpreadsheet size={17} />}>
          <input className="field" type="number" step="0.01" value={draft.rate} onChange={(event) => setDraft((current) => ({ ...current, rate: Number(event.target.value) }))} />
        </Label>
        <label className="flex items-end gap-2 pb-1 font-black">
          <input className="h-5 w-5" type="checkbox" checked={draft.active} onChange={(event) => setDraft((current) => ({ ...current, active: event.target.checked }))} />
          Active
        </label>
      </div>
      <div className="grid gap-3 md:grid-cols-4">
        <Label title="Category" icon={<Filter size={17} />}>
          <select className="field" value={draft.category} onChange={(event) => setDraft((current) => ({ ...current, category: event.target.value as PalletCategory }))}>
            {palletCategories.map((category) => (
              <option key={category} value={category}>
                {category}
              </option>
            ))}
          </select>
        </Label>
        <Label title="Photo URL" icon={<Camera size={17} />}>
          <input className="field" value={draft.photoUrl ?? ""} onChange={(event) => setDraft((current) => ({ ...current, photoUrl: event.target.value }))} placeholder="Future pallet photo" />
        </Label>
        <Label title="Customer Rate" icon={<Building2 size={17} />}>
          <input className="field" value={draft.customerRateNote ?? ""} onChange={(event) => setDraft((current) => ({ ...current, customerRateNote: event.target.value }))} placeholder="Future override" />
        </Label>
        <Label title="Location Rate" icon={<MapPin size={17} />}>
          <input className="field" value={draft.locationRateNote ?? ""} onChange={(event) => setDraft((current) => ({ ...current, locationRateNote: event.target.value }))} placeholder="Future override" />
        </Label>
      </div>
      <div className="flex flex-wrap gap-2">
        {/* New Item button (replaces the old "Add Pallet Type" custom pallet button). */}
        <button type="button" disabled={isSaving} className="touch-target flex items-center gap-2 rounded bg-workshop-500 px-4 py-2 font-black text-white disabled:cursor-not-allowed disabled:bg-steel-500" onClick={save}>
          <Check size={19} />
          {isSaving ? "Saving..." : "Create New Item"}
        </button>
        {/*
          SAVED FOR LATER — original "Add Pallet Type" custom pallet button.
          To bring it back, delete the "Create New Item" button above and
          uncomment this one.

          <button type="button" disabled={isSaving} className="touch-target flex items-center gap-2 rounded bg-workshop-500 px-4 py-2 font-black text-white disabled:cursor-not-allowed disabled:bg-steel-500" onClick={save}>
            <Check size={19} />
            {isSaving ? "Saving..." : "Add Pallet Type"}
          </button>
        */}
      </div>
      <div className="grid gap-3 md:grid-cols-[1fr_220px]">
        <Label title="Search" icon={<Search size={17} />}>
          <input className="field" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search pallet rows" />
        </Label>
        <Label title="Category" icon={<Filter size={17} />}>
          <select className="field" value={categoryFilter} onChange={(event) => setCategoryFilter(event.target.value as "All" | PalletCategory)}>
            <option value="All">All Categories</option>
            {palletCategories.map((category) => (
              <option key={category} value={category}>
                {category}
              </option>
            ))}
          </select>
        </Label>
      </div>
      <div className="overflow-hidden rounded border border-steel-100 bg-white text-steel-900">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-left text-sm">
            <thead className="bg-steel-900 text-white">
              <tr>
                <th className="p-3">Category</th>
                <th className="p-3">Description</th>
                <th className="p-3">Rate</th>
                <th className="p-3">Status</th>
                <th className="p-3">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((pallet) => (
                <tr key={pallet.id} className="border-t border-steel-100 even:bg-steel-50">
                  <td className="p-3 font-black">{pallet.category}</td>
                  <td className="p-3">
                    <strong className="block">{pallet.code}</strong>
                    <span className="text-steel-500">{pallet.description}</span>
                  </td>
                  <td className={classNames("p-3 font-black", pallet.rate < 0 ? "text-red-700" : "text-workshop-700")}>{currency(pallet.rate)}</td>
                  <td className="p-3">
                    <button type="button" className={classNames("rounded px-3 py-1 text-xs font-black", pallet.active ? "bg-workshop-500 text-white" : "bg-steel-100 text-steel-700")} onClick={() => onUpdate(pallet.id, { active: !pallet.active }).catch((caught) => setError(caught instanceof Error ? caught.message : "Could not save. Try again."))}>
                      {pallet.active ? "Active" : "Inactive"}
                    </button>
                  </td>
                  <td className="p-3">
                    <div className="flex gap-2">
                      <IconButton label={`Edit ${pallet.code}`} icon={<Edit2 size={18} />} onClick={() => edit(pallet)} />
                      <IconButton label={`Delete ${pallet.code}`} icon={<Trash2 size={18} />} danger onClick={() => deletePallet(pallet)} />
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      {editDraft && (
        <Modal title={`Edit ${editDraft.code}`} onClose={() => !isSaving && setEditDraft(null)}>
          <div className="grid gap-3">
            <Label title="Category" icon={<Filter size={17} />}>
              <select className="field" value={editDraft.category} onChange={(event) => setEditDraft((current) => current ? { ...current, category: event.target.value as PalletCategory } : current)}>
                {palletCategories.map((category) => (
                  <option key={category} value={category}>
                    {category}
                  </option>
                ))}
              </select>
            </Label>
            <Label title="Description" icon={<FileSpreadsheet size={17} />}>
              <input className="field" value={editDraft.description} onChange={(event) => setEditDraft((current) => current ? { ...current, description: event.target.value } : current)} />
            </Label>
            <Label title="Rate" icon={<FileSpreadsheet size={17} />}>
              <input className="field" type="number" step="0.01" value={editDraft.rate} onChange={(event) => setEditDraft((current) => current ? { ...current, rate: Number(event.target.value) } : current)} />
            </Label>
            <label className="flex items-center gap-2 font-black text-steel-900">
              <input className="h-5 w-5" type="checkbox" checked={editDraft.active} onChange={(event) => setEditDraft((current) => current ? { ...current, active: event.target.checked } : current)} />
              Active
            </label>
            <div className="flex flex-wrap gap-2 pt-2">
              <button type="button" disabled={isSaving} className="touch-target flex items-center gap-2 rounded bg-workshop-500 px-4 py-2 font-black text-white disabled:bg-steel-500" onClick={saveEdit}>
                <Check size={19} />
                {isSaving ? "Saving..." : "Save Changes"}
              </button>
              <button type="button" disabled={isSaving} className="touch-target flex items-center gap-2 rounded bg-steel-100 px-4 py-2 font-black text-steel-900 disabled:opacity-60" onClick={() => setEditDraft(null)}>
                <X size={19} />
                Cancel
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}

function EmployeeAdmin({
  employees,
  locations,
  shifts,
  onCreate,
  onUpdate,
  onDelete
}: {
  employees: Employee[];
  locations: Location[];
  shifts: Shift[];
  onCreate: (employee: Omit<Employee, "id">) => void | boolean | Promise<void | boolean>;
  onUpdate: (id: string, patch: Partial<Employee>) => void | boolean | Promise<void | boolean>;
  onDelete: (id: string) => void | Promise<void>;
}) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Omit<Employee, "id">>(emptyEmployee);
  const [editDraft, setEditDraft] = useState<Employee | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [message, setMessage] = useState("Ready.");
  const [error, setError] = useState("");
  const [yardFilter, setYardFilter] = useState("all");

  function reset() {
    setDraft({ ...emptyEmployee, locationId: locations[0]?.id ?? "fontana", shift: shifts[0] ?? "AM" });
    setEditingId(null);
  }

  function edit(employee: Employee) {
    setEditingId(employee.id);
    setEditDraft({ ...employee });
    setMessage(`Editing ${employee.name}.`);
    setError("");
  }

  async function save() {
    const clean = { ...draft, name: draft.name.trim() };
    if (!clean.name) return;
    // Snapshot the draft; if the admin types the next repairer during the save,
    // the draft becomes a new object and we leave their typing intact.
    const savedDraft = draft;
    setIsSaving(true);
    setError("");
    try {
      if ((await Promise.resolve(onCreate(clean))) === false) throw new Error("not saved");
      setMessage(`${clean.name} added.`);
      setDraft((current) => (current === savedDraft ? { ...emptyEmployee, locationId: locations[0]?.id ?? "fontana", shift: shifts[0] ?? "AM" } : current));
      setEditingId(null);
    } catch {
      setError("Could not save repairer. Try again.");
    } finally {
      setIsSaving(false);
    }
  }

  async function handlePhoto(file: File | undefined, target: "create" | "edit" = "create") {
    if (!file) return;
    setError("");
    let photoDataUrl: string;
    try {
      photoDataUrl = await profilePhotoDataUrl(file);
    } catch {
      setError("Couldn't read that photo. Try a JPG or PNG.");
      return;
    }
    // A fresh name each time, so the live board (which caches photos by this
    // name) shows the new face right away even if the file is "image.jpg" again.
    const photoPath = `${Date.now()}-${file.name.replace(/\.[^.]+$/, "") || "photo"}.jpg`;
    if (target === "edit") {
      setEditDraft((current) => current ? { ...current, photoDataUrl, photoPath } : current);
      return;
    }
    setDraft((current) => ({ ...current, photoDataUrl, photoPath }));
  }

  async function saveEdit() {
    if (!editDraft) return;
    const clean = { ...editDraft, name: editDraft.name.trim() };
    if (!clean.name) {
      setError("Repairer name is required.");
      return;
    }

    setIsSaving(true);
    setError("");
    try {
      if ((await Promise.resolve(onUpdate(clean.id, clean))) === false) throw new Error("not saved");
      setMessage(`${clean.name} saved.`);
      setEditDraft(null);
      setEditingId(null);
    } catch {
      setError("Could not save repairer changes. Try again.");
    } finally {
      setIsSaving(false);
    }
  }

  async function deleteRepairer(employee: Employee) {
    if (!window.confirm(`Delete ${employee.name}?`)) {
      return;
    }

    setIsSaving(true);
    setError("");
    try {
      await Promise.resolve(onDelete(employee.id));
      setMessage(`${employee.name} deleted.`);
    } catch {
      setError("Could not delete repairer. Try again.");
    } finally {
      setIsSaving(false);
    }
  }

  const yardName = (id: string) => locations.find((location) => location.id === id)?.name ?? id;
  const grouped = yardFilter === "grouped";
  const visibleEmployees = yardFilter === "all" || grouped ? employees : employees.filter((employee) => employee.locationId === yardFilter);
  const sortByYardThenManager = (a: Employee, b: Employee) => {
    const byYard = yardName(a.locationId).localeCompare(yardName(b.locationId));
    if (byYard !== 0) return byYard;
    const managerRank = (employee: Employee) => (employee.role === "supervisor" ? 0 : 1);
    if (managerRank(a) !== managerRank(b)) return managerRank(a) - managerRank(b);
    return compareByLastName(a.name, b.name);
  };
  const sortedEmployees = [...visibleEmployees].sort(sortByYardThenManager);
  // When grouped, split into one section per yard; otherwise one flat section.
  const sections = grouped
    ? locations
        .map((location) => ({ title: location.name, people: sortedEmployees.filter((employee) => employee.locationId === location.id) }))
        .filter((section) => section.people.length > 0)
    : [{ title: "", people: sortedEmployees }];

  return (
    <div className="grid gap-4">
      <SaveNotice message={message} error={error} />
      <div className="grid gap-3 md:grid-cols-[1fr_140px_140px_120px_auto]">
        <Label title="Repairer Name" icon={<UserRound size={17} />}>
          <input className="field" value={draft.name} onChange={(event) => setDraft((current) => ({ ...current, name: event.target.value }))} placeholder="Repairer name" />
        </Label>
        <Label title="Yard" icon={<MapPin size={17} />}>
          <select className="field" value={draft.locationId} onChange={(event) => setDraft((current) => ({ ...current, locationId: event.target.value }))}>
            {locations.map((location) => (
              <option key={location.id} value={location.id}>
                {location.name}
              </option>
            ))}
          </select>
        </Label>
        <Label title="Role" icon={<ShieldCheck size={17} />}>
          <select className="field" value={draft.role ?? "employee"} onChange={(event) => setDraft((current) => ({ ...current, role: event.target.value as Role }))}>
            <option value="employee">Repairer</option>
            <option value="supervisor">Yard Manager</option>
          </select>
        </Label>
        <Label title="Shift" icon={<Clock size={17} />}>
          <select className="field" value={draft.shift} onChange={(event) => setDraft((current) => ({ ...current, shift: event.target.value as Shift }))}>
            {shifts.map((shift) => (
              <option key={shift} value={shift}>
                {shift}
              </option>
            ))}
          </select>
        </Label>
        <label className="flex items-end gap-2 pb-1 font-black">
          <input className="h-5 w-5" type="checkbox" checked={draft.active} onChange={(event) => setDraft((current) => ({ ...current, active: event.target.checked }))} />
          Active
        </label>
      </div>
      <div className="grid gap-3 md:grid-cols-[220px_1fr]">
        <div className="grid gap-2">
          <span className="flex items-center gap-1.5 text-sm font-black">
            <ImagePlus size={17} />
            Profile Photo
          </span>
          <div className="flex items-center gap-3">
            <Avatar employee={{ ...draft, id: "draft" }} size="lg" />
            <div className="flex-1">
              <DropZone onFiles={(dropped) => handlePhoto(dropped[0])} label="Drag & drop or tap to add a photo" multiple={false} />
            </div>
          </div>
          {draft.photoDataUrl && (
            <button type="button" className="touch-target rounded bg-red-700 px-3 py-2 font-black text-white" onClick={() => setDraft((current) => ({ ...current, photoDataUrl: "", photoPath: "" }))}>
              Remove Photo
            </button>
          )}
        </div>
        <Label title="Notes" icon={<FileSpreadsheet size={17} />}>
          <textarea className="field min-h-28 resize-none" value={draft.notes ?? ""} onChange={(event) => setDraft((current) => ({ ...current, notes: event.target.value }))} placeholder="Default station, skills, schedule, payroll notes" />
        </Label>
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={isSaving} className="touch-target flex items-center gap-2 rounded bg-workshop-500 px-4 py-2 font-black text-white disabled:cursor-not-allowed disabled:bg-steel-500" onClick={save}>
          <Check size={19} />
          {isSaving ? "Saving..." : "Add Repairer"}
        </button>
      </div>
      <div className="grid gap-3 sm:grid-cols-[260px_1fr] sm:items-end">
        <Label title="Filter by Yard" icon={<MapPin size={17} />}>
          <select className="field" value={yardFilter} onChange={(event) => setYardFilter(event.target.value)}>
            <option value="all">All Yards (flat list)</option>
            <option value="grouped">Everyone, grouped by yard</option>
            {locations.map((location) => (
              <option key={location.id} value={location.id}>
                {location.name} only
              </option>
            ))}
          </select>
        </Label>
        <p className="pb-2 text-sm font-bold text-steel-500">
          Showing {sortedEmployees.length} {sortedEmployees.length === 1 ? "person" : "people"}
          {yardFilter === "all" ? " across all yards" : grouped ? " grouped by yard" : ` in ${yardName(yardFilter)}`}.
        </p>
      </div>
      {sections.map((section) => (
        <div key={section.title || "all"} className="grid gap-3">
          {section.title && (
            <h3 className="flex items-center gap-2 border-b border-steel-100 pb-1 text-lg font-black">
              <MapPin size={18} className="text-workshop-700" />
              {section.title}
              <span className="text-sm font-bold text-steel-500">· {section.people.length}</span>
            </h3>
          )}
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {section.people.map((employee) => (
              <div key={employee.id} className="rounded border border-steel-100 bg-white p-4 text-steel-900">
                <div className="flex items-start gap-3">
                  <Avatar employee={employee} size="lg" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <h3 className="truncate text-lg font-black">{employee.name}</h3>
                      {employee.role === "supervisor" && (
                        <span className="flex shrink-0 items-center gap-1 rounded bg-steel-900 px-2 py-0.5 text-xs font-black text-white">
                          <ShieldCheck size={12} />
                          Yard Manager
                        </span>
                      )}
                    </div>
                    <p className="text-sm text-steel-500">{yardName(employee.locationId)} · {employee.shift}</p>
                    <p className="mt-1 text-sm text-steel-500">{employee.notes || "No notes"}</p>
                  </div>
                </div>
                <div className="mt-4 grid grid-cols-[1fr_52px_52px] gap-2">
                  <button type="button" className={classNames("touch-target rounded px-3 py-2 text-sm font-black", employee.active ? "bg-workshop-500 text-white" : "bg-steel-100 text-steel-700")} onClick={() => onUpdate(employee.id, { active: !employee.active })}>
                    {employee.active ? "Active" : "Inactive"}
                  </button>
                  <IconButton label={`Edit ${employee.name}`} icon={<Edit2 size={18} />} onClick={() => edit(employee)} />
                  <IconButton label={`Delete ${employee.name}`} icon={<Trash2 size={18} />} danger onClick={() => deleteRepairer(employee)} />
                </div>
              </div>
            ))}
          </div>
        </div>
      ))}
      {editDraft && (
        <Modal title={`Edit ${editDraft.name}`} onClose={() => !isSaving && setEditDraft(null)}>
          <div className="grid gap-3">
            <Label title="Repairer Name" icon={<UserRound size={17} />}>
              <input className="field" value={editDraft.name} onChange={(event) => setEditDraft((current) => current ? { ...current, name: event.target.value } : current)} />
            </Label>
            <div className="grid gap-3 sm:grid-cols-3">
              <Label title="Yard" icon={<MapPin size={17} />}>
                <select className="field" value={editDraft.locationId} onChange={(event) => setEditDraft((current) => current ? { ...current, locationId: event.target.value } : current)}>
                  {locations.map((location) => (
                    <option key={location.id} value={location.id}>
                      {location.name}
                    </option>
                  ))}
                </select>
              </Label>
              <Label title="Role" icon={<ShieldCheck size={17} />}>
                <select className="field" value={editDraft.role ?? "employee"} onChange={(event) => setEditDraft((current) => current ? { ...current, role: event.target.value as Role } : current)}>
                  <option value="employee">Repairer</option>
                  <option value="supervisor">Yard Manager</option>
                </select>
              </Label>
              <Label title="Shift" icon={<Clock size={17} />}>
                <select className="field" value={editDraft.shift} onChange={(event) => setEditDraft((current) => current ? { ...current, shift: event.target.value as Shift } : current)}>
                  {shifts.map((shift) => (
                    <option key={shift} value={shift}>
                      {shift}
                    </option>
                  ))}
                </select>
              </Label>
            </div>
            <div className="grid gap-3 sm:grid-cols-[180px_1fr]">
              <div className="grid gap-2">
                <span className="flex items-center gap-1.5 text-sm font-black text-steel-900">
                  <ImagePlus size={17} />
                  Photo
                </span>
                <Avatar employee={editDraft} size="lg" />
                <DropZone onFiles={(dropped) => handlePhoto(dropped[0], "edit")} label="Drag & drop or tap to add a photo" multiple={false} />
                {editDraft.photoDataUrl && (
                  <button type="button" className="touch-target rounded bg-red-700 px-3 py-2 font-black text-white" onClick={() => setEditDraft((current) => current ? { ...current, photoDataUrl: "", photoPath: "" } : current)}>
                    Remove Photo
                  </button>
                )}
              </div>
              <Label title="Notes" icon={<FileSpreadsheet size={17} />}>
                <textarea className="field min-h-32 resize-none" value={editDraft.notes ?? ""} onChange={(event) => setEditDraft((current) => current ? { ...current, notes: event.target.value } : current)} />
              </Label>
            </div>
            <label className="flex items-center gap-2 font-black text-steel-900">
              <input className="h-5 w-5" type="checkbox" checked={editDraft.active} onChange={(event) => setEditDraft((current) => current ? { ...current, active: event.target.checked } : current)} />
              Active
            </label>
            <div className="flex flex-wrap gap-2 pt-2">
              <button type="button" disabled={isSaving} className="touch-target flex items-center gap-2 rounded bg-workshop-500 px-4 py-2 font-black text-white disabled:bg-steel-500" onClick={saveEdit}>
                <Check size={19} />
                {isSaving ? "Saving..." : "Save Repairer"}
              </button>
              <button type="button" disabled={isSaving} className="touch-target flex items-center gap-2 rounded bg-steel-100 px-4 py-2 font-black text-steel-900 disabled:opacity-60" onClick={() => setEditDraft(null)}>
                <X size={19} />
                Cancel
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}

function LocationShiftAdmin({ locations, shifts, onLocationsChange, onShiftsChange }: { locations: Location[]; shifts: Shift[]; onLocationsChange: (locations: Location[]) => void; onShiftsChange: (shifts: Shift[]) => void }) {
  const [locationName, setLocationName] = useState("");
  const [shiftName, setShiftName] = useState("");

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <div className="grid gap-3">
        <h3 className="text-xl font-black">Locations</h3>
        <div className="grid grid-cols-[1fr_auto] gap-2">
          <input className="field" value={locationName} onChange={(event) => setLocationName(event.target.value)} placeholder="New location" />
          <button type="button" className="touch-target rounded bg-workshop-500 px-4 font-black text-white" onClick={() => {
            if (!locationName.trim()) return;
            onLocationsChange([...locations, { id: locationName.toLowerCase().replaceAll(" ", "-"), name: locationName.trim(), active: true }]);
            setLocationName("");
          }}>
            Add
          </button>
        </div>
        {locations.map((location) => (
          <div key={location.id} className="flex items-center justify-between rounded border border-steel-100 bg-white p-3 text-steel-900">
            <strong>{location.name}</strong>
            <div className="flex gap-2">
              <button type="button" className="rounded bg-steel-100 px-3 py-1 text-sm font-black" onClick={() => onLocationsChange(locations.map((item) => item.id === location.id ? { ...item, active: !item.active } : item))}>
                {location.active ? "Active" : "Inactive"}
              </button>
              <button type="button" className="rounded bg-red-700 px-3 py-1 text-sm font-black text-white" onClick={() => onLocationsChange(locations.filter((item) => item.id !== location.id))}>
                Delete
              </button>
            </div>
          </div>
        ))}
      </div>
      <div className="grid gap-3">
        <h3 className="text-xl font-black">Shifts</h3>
        <div className="grid grid-cols-[1fr_auto] gap-2">
          <input className="field" value={shiftName} onChange={(event) => setShiftName(event.target.value)} placeholder="New shift" />
          <button type="button" className="touch-target rounded bg-workshop-500 px-4 font-black text-white" onClick={() => {
            if (!shiftName.trim()) return;
            onShiftsChange([...shifts, shiftName.trim() as Shift]);
            setShiftName("");
          }}>
            Add
          </button>
        </div>
        {shifts.map((shift) => (
          <div key={shift} className="flex items-center justify-between rounded border border-steel-100 bg-white p-3 text-steel-900">
            <strong>{shift}</strong>
            <button type="button" className="rounded bg-red-700 px-3 py-1 text-sm font-black text-white" onClick={() => onShiftsChange(shifts.filter((item) => item !== shift))}>
              Delete
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

function StatusBadge({ status }: { status: CountSheetStatus }) {
  return (
    <span
      className={classNames(
        "rounded px-2 py-1 text-xs font-black",
        status === "Approved" && "bg-workshop-500 text-white",
        status === "Rejected" && "bg-red-700 text-white",
        status === "Pending" && "bg-steel-200 text-steel-900"
      )}
    >
      {status}
    </span>
  );
}

function EntryEditorModal({
  mode,
  entry,
  employees,
  locations,
  shifts,
  palletTypes,
  supplyTypes,
  settings,
  onClose,
  onSave
}: {
  mode: "edit" | "view";
  entry: DailyEntry;
  employees: Employee[];
  locations: Location[];
  shifts: Shift[];
  palletTypes: PalletType[];
  supplyTypes: SupplyType[];
  settings: PayrollSettings;
  onClose: () => void;
  onSave: (entry: DailyEntry) => void;
}) {
  const [draft, setDraft] = useState<EntryForm>(() => entryToForm(entry, palletTypes));
  const readOnly = mode === "view";
  const calc = calculateEntry({ ...draft, id: entry.id, createdAt: entry.createdAt }, palletTypes, settings);
  const visiblePallets = palletTypes.filter((pallet) => pallet.active || draft.lines.some((line) => line.palletTypeId === pallet.id));

  function updateDraft<T extends keyof EntryForm>(key: T, value: EntryForm[T]) {
    setDraft((current) => ({ ...current, [key]: value }));
  }

  function updateQuantity(palletTypeId: string, quantity: number) {
    setDraft((current) => {
      const existing = current.lines.some((line) => line.palletTypeId === palletTypeId);
      const lines = existing
        ? current.lines.map((line) => (line.palletTypeId === palletTypeId ? { palletTypeId, quantity: Math.max(0, Number(quantity) || 0) } : line))
        : [...current.lines, { palletTypeId, quantity: Math.max(0, Number(quantity) || 0) }];
      return { ...current, lines };
    });
  }

  // Supplies edit the same way pallets do here — a day-total count per type.
  function updateSupply(supplyTypeId: string, quantity: number) {
    setDraft((current) => {
      const qty = Math.max(0, Number(quantity) || 0);
      const without = (current.supplies ?? []).filter((line) => line.supplyTypeId !== supplyTypeId);
      return { ...current, supplies: qty === 0 ? without : [...without, { supplyTypeId, quantity: qty }] };
    });
  }

  function save() {
    const cleanLines = draft.lines.filter((line) => line.quantity !== 0);
    // Keep the flat `lines` and the per-phase `phases` in sync so the edit reads
    // the same on the production grid, payroll, AND the entry screen (which is
    // phase-based). This modal edits aggregate quantities, so the totals land in
    // Phase 1 while every phase keeps its photos and bypassed state.
    const phases = normalizePhases(draft.phases).map((phase, index) => {
      const lines = index === 0 ? cleanLines : [];
      return { ...phase, lines, amount: phasePalletCount({ ...phase, lines }, palletTypes) };
    });
    onSave({
      ...entry,
      ...draft,
      manualHours: Number(draft.manualHours),
      lines: cleanLines,
      phases,
      supplies: (draft.supplies ?? []).filter((line) => line.quantity !== 0)
    });
  }

  return (
    <Modal title={readOnly ? "View Production Entry" : "Edit Production Entry"} onClose={onClose}>
      <div className="grid gap-4">
        <div className="grid gap-3 md:grid-cols-4">
          <Label title="Date" icon={<CalendarDays size={17} />}>
            <CalendarField
              single
              disabled={readOnly}
              value={{ mode: "day", start: draft.date, end: draft.date }}
              onChange={(selection) => updateDraft("date", selection.start)}
            />
          </Label>
          <Label title="Repairer" icon={<UserRound size={17} />}>
            <select disabled={readOnly} className="field" value={draft.employeeId} onChange={(event) => updateDraft("employeeId", event.target.value)}>
              {employees.map((employee) => (
                <option key={employee.id} value={employee.id}>{employee.name}</option>
              ))}
            </select>
          </Label>
          <Label title="Location" icon={<MapPin size={17} />}>
            <select disabled={readOnly} className="field" value={draft.locationId} onChange={(event) => updateDraft("locationId", event.target.value)}>
              {locations.map((location) => (
                <option key={location.id} value={location.id}>{location.name}</option>
              ))}
            </select>
          </Label>
          <Label title="Shift" icon={<Clock size={17} />}>
            <select disabled={readOnly} className="field" value={draft.shift} onChange={(event) => updateDraft("shift", event.target.value as Shift)}>
              {shifts.map((shift) => (
                <option key={shift} value={shift}>{shift}</option>
              ))}
            </select>
          </Label>
        </div>
        <div className="grid gap-3 md:grid-cols-4">
          <Label title="Clock In" icon={<Clock size={17} />}>
            <select disabled={readOnly} className="field" value={draft.clockIn} onChange={(event) => updateDraft("clockIn", event.target.value)}>
              {timeOptions.map((time) => <option key={time} value={time}>{time}</option>)}
            </select>
          </Label>
          <Label title="Clock Out" icon={<Clock size={17} />}>
            <select disabled={readOnly} className="field" value={draft.clockOut} onChange={(event) => updateDraft("clockOut", event.target.value)}>
              {timeOptions.map((time) => <option key={time} value={time}>{time}</option>)}
            </select>
          </Label>
          <Label title="Hours" icon={<Clock size={17} />}>
            <input disabled={readOnly} className="field" type="number" min="0" step="0.25" value={draft.manualHours} onChange={(event) => updateDraft("manualHours", Number(event.target.value))} />
          </Label>
          <Label title="Break / Lunch" icon={<Clock size={17} />}>
            <select disabled={readOnly} className="field" value={draft.breakProfile} onChange={(event) => updateDraft("breakProfile", event.target.value as BreakProfile)}>
              <option value="standard">15 paid break + 30 unpaid lunch</option>
              <option value="paidLunch">Paid 30-minute lunch</option>
              <option value="noLunch">No lunch deduction</option>
            </select>
          </Label>
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
          <Metric label="Qty" value={wholeNumber(calc.quantity)} />
          <Metric label="Piece" value={currency(calc.pieceEarnings)} />
          <Metric label="Make-up" value={currency(calc.additionalOwed)} />
          <Metric label="OT" value={`${calc.overtimeHours.toFixed(2)} hrs`} />
          <Metric label="Total" value={currency(calc.totalPay)} />
        </div>
        <div className="overflow-hidden rounded border border-steel-100">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-left text-sm">
              <thead className="bg-steel-900 text-white">
                <tr>
                  <th className="p-3">Category</th>
                  <th className="p-3">Pallet</th>
                  <th className="p-3">Rate</th>
                  <th className="p-3">Quantity</th>
                  <th className="p-3">Earned</th>
                </tr>
              </thead>
              <tbody>
                {visiblePallets.map((pallet) => {
                  const lineForPallet = draft.lines.find((line) => line.palletTypeId === pallet.id);
                  const quantity = lineForPallet?.quantity ?? 0;
                  const parts = lineForPallet?.parts;
                  return (
                    <tr key={pallet.id} className="border-t border-steel-100 even:bg-steel-50">
                      <td className="p-3 font-black">{pallet.category}</td>
                      <td className="p-3"><strong>{pallet.code}</strong><span className="block text-steel-500">{pallet.description}</span></td>
                      <td className="p-3">{currency(pallet.rate)}</td>
                      <td className="p-3">
                        <div className="flex items-center gap-2">
                          <input disabled={readOnly} className="field max-w-28 text-center font-black" type="number" min="0" placeholder="0" value={quantity === 0 ? "" : quantity} onChange={(event) => updateQuantity(pallet.id, Number(event.target.value))} />
                          {parts && parts.length > 1 && (
                            <span className="text-xs font-bold text-workshop-700">{parts.join(" + ")} = {quantity}</span>
                          )}
                        </div>
                      </td>
                      <td className="p-3 font-black">{currency(quantity * pallet.rate)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
        {/* Supplies used that day, editable like the pallet quantities above. */}
        {supplyTypes.filter((supply) => supply.active).length > 0 && (
          <div className="overflow-hidden rounded border border-steel-100">
            <table className="w-full text-left text-sm">
              <thead className="bg-steel-900 text-white">
                <tr>
                  <th className="p-3">Supply — whole day</th>
                  <th className="w-[160px] p-3">Quantity</th>
                </tr>
              </thead>
              <tbody>
                {supplyTypes
                  .filter((supply) => supply.active)
                  .map((supply) => {
                    const quantity = (draft.supplies ?? []).find((line) => line.supplyTypeId === supply.id)?.quantity ?? 0;
                    return (
                      <tr key={supply.id} className="border-t border-steel-100 even:bg-steel-50">
                        <td className="p-3">
                          <span className="block font-black">{supply.name}</span>
                          <span className="block text-xs font-bold text-steel-500">per {supply.unit}</span>
                        </td>
                        <td className="p-3">
                          <input
                            disabled={readOnly}
                            type="number"
                            inputMode="numeric"
                            min={0}
                            className="w-24 rounded border border-steel-200 bg-white px-1 py-2 text-center font-black text-steel-900 outline-none focus:border-workshop-500 disabled:bg-steel-50"
                            value={quantity === 0 ? "" : quantity}
                            placeholder="0"
                            onChange={(event) => updateSupply(supply.id, Number(event.target.value))}
                          />
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
        )}
        <Label title="Notes" icon={<FileSpreadsheet size={17} />}>
          <textarea disabled={readOnly} className="field min-h-24 resize-none" value={draft.notes ?? ""} onChange={(event) => updateDraft("notes", event.target.value)} />
        </Label>
        <div className="flex flex-wrap gap-2">
          {!readOnly && (
            <button type="button" className="touch-target flex items-center gap-2 rounded bg-workshop-500 px-4 py-2 font-black text-white" onClick={save}>
              <Save size={19} />
              Save Entry
            </button>
          )}
          <button type="button" className="touch-target rounded bg-steel-100 px-4 py-2 font-black text-steel-900" onClick={onClose}>Close</button>
        </div>
      </div>
    </Modal>
  );
}

function RepairerProfileModal({
  employee,
  entries,
  employees,
  locations,
  palletTypes,
  settings,
  selectedWeek,
  onClose,
  onEditEntry,
  onViewEntry
}: {
  employee?: Employee;
  entries: DailyEntry[];
  employees: Employee[];
  locations: Location[];
  palletTypes: PalletType[];
  settings: PayrollSettings;
  selectedWeek: string;
  onClose: () => void;
  onEditEntry: (entry: DailyEntry) => void;
  onViewEntry: (entry: DailyEntry) => void;
}) {
  if (!employee) return null;

  const weekDays = getWeekDays(selectedWeek);
  const employeeEntries = entries.filter((entry) => entry.employeeId === employee.id);
  const weeklyEntries = employeeEntries.filter((entry) => weekDays.includes(entry.date));
  const allReport = buildReport(employeeEntries, palletTypes, employees, locations, settings);
  const weekReport = buildReport(weeklyEntries, palletTypes, employees, locations, settings);

  return (
    <Modal title={`${employee.name} Profile`} onClose={onClose}>
      <div className="grid gap-4">
        <div className="flex items-center gap-4 rounded bg-steel-50 p-4">
          <Avatar employee={employee} size="lg" />
          <div>
            <h3 className="text-2xl font-black">{employee.name}</h3>
            <p className="text-steel-500">{locations.find((location) => location.id === employee.locationId)?.name ?? employee.locationId} · {employee.shift}</p>
            <p className="text-sm text-steel-500">{employee.notes || "No notes"}</p>
          </div>
        </div>
        <div className="grid gap-2 sm:grid-cols-4">
          <Metric label="Week Qty" value={wholeNumber(weekReport.summary.quantity)} />
          <Metric label="Week Pay" value={currency(weekReport.summary.totalPay)} />
          <Metric label="History Qty" value={wholeNumber(allReport.summary.quantity)} />
          <Metric label="History Pay" value={currency(allReport.summary.totalPay)} />
        </div>
        <div className="h-56 rounded border border-steel-100 p-3">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={weekDays.map((day) => {
              const dayReport = buildReport(weeklyEntries.filter((entry) => entry.date === day), palletTypes, employees, locations, settings);
              return { day: formatDayHeader(day).split(" ")[0], total: dayReport.summary.totalPay, quantity: dayReport.summary.quantity };
            })}>
              <CartesianGrid strokeDasharray="3 3" />
              <XAxis dataKey="day" />
              <YAxis />
              <Tooltip />
              <Bar dataKey="quantity" fill="#2d7d71" name="Quantity" />
              <Bar dataKey="total" fill="#2a6b40" name="Pay" />
            </BarChart>
          </ResponsiveContainer>
        </div>
        <EntryHistory
          compact
          entries={employeeEntries.slice(0, 20)}
          employees={employees}
          locations={locations}
          palletTypes={palletTypes}
          settings={settings}
          onEditEntry={onEditEntry}
          onViewEntry={onViewEntry}
          onDeleteEntry={() => undefined}
          onSelectEmployee={() => undefined}
        />
      </div>
    </Modal>
  );
}

function getLinkedEntries(entries: DailyEntry[], sheet: Pick<CountSheet, "date" | "locationId" | "shift">) {
  return entries.filter((entry) => entry.date === sheet.date && entry.locationId === sheet.locationId && entry.shift === sheet.shift);
}

function getLinkedCountSheets(countSheets: CountSheet[], entry: Pick<DailyEntry, "date" | "locationId" | "shift">) {
  return countSheets.filter((sheet) => sheet.date === entry.date && sheet.locationId === entry.locationId && sheet.shift === entry.shift);
}

function buildCountSheetStats(countSheets: CountSheet[], entries: DailyEntry[], locations: Location[], shifts: Shift[]) {
  const uploadedToday = countSheets.filter((sheet) => sheet.date === today).length;
  const pending = countSheets.filter((sheet) => sheet.status === "Pending").length;
  const approved = countSheets.filter((sheet) => sheet.status === "Approved").length;
  const rejected = countSheets.filter((sheet) => sheet.status === "Rejected").length;
  const productionKeys = new Map<string, { date: string; locationId: string; shift: Shift }>();

  for (const entry of entries) {
    productionKeys.set(`${entry.date}|${entry.locationId}|${entry.shift}`, {
      date: entry.date,
      locationId: entry.locationId,
      shift: entry.shift
    });
  }

  const uploadedKeys = new Set(countSheets.map((sheet) => `${sheet.date}|${sheet.locationId}|${sheet.shift}`));
  const missing = Array.from(productionKeys.values())
    .filter((item) => !uploadedKeys.has(`${item.date}|${item.locationId}|${item.shift}`))
    .map((item) => `${item.date} ${locations.find((location) => location.id === item.locationId)?.name ?? item.locationId} ${item.shift}`);

  return {
    uploadedToday,
    pending,
    approved,
    rejected,
    missing,
    expectedToday: locations.filter((location) => location.active).length * shifts.length
  };
}

function getPalletDisplay(pallet: PalletType | undefined, palletTypeId: string) {
  if (!pallet) {
    console.warn(`Unknown pallet type referenced in production entry: ${palletTypeId}`);
    return {
      label: `Unknown Pallet Type (ID: ${palletTypeId || "missing"})`,
      category: "Unknown",
      rate: 0
    };
  }

  const code = pallet.code.trim();
  const description = pallet.description.trim();
  const isInternalCode = /^(no-\d+|undefined|null)$/i.test(code);
  const label = [isInternalCode ? "" : code, description].filter(Boolean).join(" ").trim();

  if (!label || /^(no-\d+|undefined|null)$/i.test(label)) {
    console.warn(`Pallet type has an unsafe display label: ${pallet.id}`);
  }

  return {
    label: label || "Unknown Pallet Type",
    category: pallet.category || "Unknown",
    rate: Number(pallet.rate) || 0
  };
}

function slugify(value: string) {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function findPalletType(palletTypes: PalletType[], palletTypeId: string) {
  if (!palletTypeId) return undefined;
  const normalizedId = legacyPalletTypeAliases[palletTypeId] ?? palletTypeId;
  return palletTypes.find((pallet) => {
    const fullLabel = `${pallet.code} ${pallet.description}`.trim();
    return (
      pallet.id === normalizedId ||
      pallet.code === normalizedId ||
      slugify(pallet.code) === normalizedId ||
      slugify(fullLabel) === normalizedId
    );
  });
}

function getResolvedPalletTypeId(palletTypes: PalletType[], palletTypeId: string) {
  return findPalletType(palletTypes, palletTypeId)?.id ?? palletTypeId;
}

function buildReport(entries: DailyEntry[], palletTypes: PalletType[], employees: Employee[], locations: Location[], settings: PayrollSettings) {
  const byPalletMap = new Map<string, { id: string; palletTypeId: string; label: string; category: string; quantity: number; piecePay: number; orphaned: boolean }>();
  const byEmployeeMap = new Map<string, { employee: Employee; quantity: number; piecePay: number; makeup: number; totalPay: number; hours: number; dailyOvertime: number; weeklyOvertime: number }>();
  const byDayMap = new Map<string, { label: string; quantity: number; piecePay: number; totalPay: number }>();
  const byWeekMap = new Map<string, { label: string; quantity: number; piecePay: number; totalPay: number }>();
  const weeklyHours = new Map<string, number>();

  const summary = { quantity: 0, piecePay: 0, makeup: 0, totalPay: 0, dailyOvertime: 0, weeklyOvertime: 0 };

  for (const entry of entries) {
    const calc = calculateEntry(entry, palletTypes, settings);
    const employee = employees.find((item) => item.id === entry.employeeId) ?? { id: entry.employeeId, name: entry.employeeId, locationId: entry.locationId, shift: entry.shift, active: true };
    const employeeRow = byEmployeeMap.get(employee.id) ?? { employee, quantity: 0, piecePay: 0, makeup: 0, totalPay: 0, hours: 0, dailyOvertime: 0, weeklyOvertime: 0 };
    const weekKey = getWeekKey(entry.date);
    weeklyHours.set(`${employee.id}-${weekKey}`, (weeklyHours.get(`${employee.id}-${weekKey}`) ?? 0) + calc.paidHours);

    summary.quantity += calc.quantity;
    summary.piecePay += calc.pieceEarnings;
    summary.makeup += calc.additionalOwed;
    summary.totalPay += calc.totalPay;
    summary.dailyOvertime += calc.overtimeHours;

    employeeRow.quantity += calc.quantity;
    employeeRow.piecePay += calc.pieceEarnings;
    employeeRow.makeup += calc.additionalOwed;
    employeeRow.totalPay += calc.totalPay;
    employeeRow.hours += calc.paidHours;
    employeeRow.dailyOvertime += calc.overtimeHours;
    byEmployeeMap.set(employee.id, employeeRow);

    const day = byDayMap.get(entry.date) ?? { label: entry.date, quantity: 0, piecePay: 0, totalPay: 0 };
    day.quantity += calc.quantity;
    day.piecePay += calc.pieceEarnings;
    day.totalPay += calc.totalPay;
    byDayMap.set(entry.date, day);

    const week = byWeekMap.get(weekKey) ?? { label: weekKey, quantity: 0, piecePay: 0, totalPay: 0 };
    week.quantity += calc.quantity;
    week.piecePay += calc.pieceEarnings;
    week.totalPay += calc.totalPay;
    byWeekMap.set(weekKey, week);

    for (const line of entry.lines) {
      if (!line.palletTypeId) {
        console.warn(`Production entry ${entry.id} has a missing palletTypeId.`);
      }
      const pallet = findPalletType(palletTypes, line.palletTypeId);
      const palletDisplay = getPalletDisplay(pallet, line.palletTypeId);
      const key = pallet?.id ?? `unknown-${line.palletTypeId || entry.id}`;
      const row = byPalletMap.get(key) ?? {
        id: key,
        palletTypeId: line.palletTypeId || "missing",
        label: palletDisplay.label,
        category: palletDisplay.category,
        quantity: 0,
        piecePay: 0,
        orphaned: !pallet
      };
      row.quantity += line.quantity;
      row.piecePay += line.quantity * palletDisplay.rate;
      byPalletMap.set(key, row);
    }
  }

  for (const [key, hours] of weeklyHours) {
    const employeeId = key.split("-").slice(0, -3).join("-");
    const overtime = Math.max(0, hours - 40);
    const row = byEmployeeMap.get(employeeId);
    if (row) {
      row.weeklyOvertime += overtime;
      summary.weeklyOvertime += overtime;
    }
  }

  return {
    summary,
    byPallet: Array.from(byPalletMap.values()).sort((a, b) => b.quantity - a.quantity),
    byEmployee: Array.from(byEmployeeMap.values()).sort((a, b) => b.quantity - a.quantity),
    byDay: Array.from(byDayMap.values()).sort((a, b) => a.label.localeCompare(b.label)),
    byWeek: Array.from(byWeekMap.values()).sort((a, b) => a.label.localeCompare(b.label)),
    locations
  };
}

function Leaderboard({ rows, onSelectEmployee }: { rows: ReturnType<typeof buildReport>["byEmployee"]; onSelectEmployee: (employeeId: string) => void }) {
  return (
    <div className="rounded border border-steel-100 bg-white p-4 text-steel-900">
      <h3 className="mb-3 text-lg font-black">Top Repairers</h3>
      <div className="grid gap-3">
        {rows.slice(0, 6).map((row) => (
          <div key={row.employee.id} className="flex items-center justify-between gap-3 rounded bg-steel-50 p-3">
            <button type="button" className="flex items-center gap-3 text-left" onClick={() => onSelectEmployee(row.employee.id)}>
              <Avatar employee={row.employee} />
              <div>
                <strong className="block">{row.employee.name}</strong>
                <span className="text-sm text-steel-500">{wholeNumber(row.quantity)} pallets</span>
              </div>
            </button>
            <strong>{currency(row.totalPay)}</strong>
          </div>
        ))}
      </div>
    </div>
  );
}

function EmployeeTable({ rows, onSelectEmployee }: { rows: ReturnType<typeof buildReport>["byEmployee"]; onSelectEmployee: (employeeId: string) => void }) {
  return (
    <div className="overflow-hidden rounded border border-steel-100 bg-white text-steel-900">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[900px] text-left text-sm">
          <thead className="bg-steel-900 text-white">
            <tr>
              <th className="p-3">Employee</th>
              <th className="p-3">Quantity</th>
              <th className="p-3">Hours</th>
              <th className="p-3">Piece Pay</th>
              <th className="p-3">Make-up</th>
              <th className="p-3">Daily OT</th>
              <th className="p-3">Weekly OT</th>
              <th className="p-3">Total Pay</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.employee.id} className="border-t border-steel-100 even:bg-steel-50">
                <td className="p-3">
                  <button type="button" className="flex items-center gap-2 font-black text-workshop-700" onClick={() => onSelectEmployee(row.employee.id)}>
                    <Avatar employee={row.employee} />
                    <strong>{row.employee.name}</strong>
                  </button>
                </td>
                <td className="p-3">{wholeNumber(row.quantity)}</td>
                <td className="p-3">{row.hours.toFixed(2)}</td>
                <td className="p-3">{currency(row.piecePay)}</td>
                <td className="p-3">{currency(row.makeup)}</td>
                <td className="p-3">{row.dailyOvertime.toFixed(2)}</td>
                <td className="p-3">{row.weeklyOvertime.toFixed(2)}</td>
                <td className="p-3 font-black">{currency(row.totalPay)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// Supplies used over the filtered range — nails and blades on the on-screen
// payroll report, so it shows everything the Pay PDF does. Counts show for
// everyone allowed here; the money columns are admin-only.
function SuppliesBreakdown({
  entries,
  employees,
  supplyTypes,
  showCost
}: {
  entries: DailyEntry[];
  employees: Employee[];
  supplyTypes: SupplyType[];
  showCost: boolean;
}) {
  const active = supplyTypes.filter((supply) => supply.active);
  if (active.length === 0) return null;

  // Group by the person's NAME (like the rest of payroll) so entries saved
  // under an older employee id still land on the right row.
  const byPerson = new Map<string, { name: string; counts: number[]; entries: DailyEntry[] }>();
  for (const entry of entries) {
    if (!entry.supplies?.length) continue;
    const name = employees.find((employee) => employee.id === entry.employeeId)?.name ?? entry.employeeId;
    const key = normName(name);
    const row = byPerson.get(key) ?? { name, counts: active.map(() => 0), entries: [] };
    row.entries.push(entry);
    active.forEach((supply, index) => {
      row.counts[index] += (entry.supplies ?? [])
        .filter((line) => line.supplyTypeId === supply.id)
        .reduce((total, line) => total + Number(line.quantity || 0), 0);
    });
    byPerson.set(key, row);
  }
  const people = [...byPerson.values()].sort((a, b) => compareByLastName(a.name, b.name));
  const totals = active.map((supply) => supplyCount(entries, supply.id));
  // Each day at that day's price (lib/supplyPrices).
  const rowCost = (rowEntries: DailyEntry[]) => active.reduce((sum, supply) => sum + supplyCostFor(rowEntries, supply), 0);
  // The header shows the price only when it's the same across this range.
  const headerPrice = (supply: SupplyType) => {
    const rates = new Set(entries.filter((entry) => entry.supplies?.some((line) => line.supplyTypeId === supply.id)).map((entry) => supplyPriceOn(supply, entry.date)));
    if (rates.size > 1) return "price varies";
    const rate = rates.size === 1 ? [...rates][0] : supply.unitCost;
    return rate != null ? `${currency(rate)} per ${supply.unit}` : "";
  };

  return (
    <div className="overflow-hidden rounded border border-steel-100 bg-white text-steel-900">
      <div className="border-b border-steel-100 p-3">
        <h3 className="text-lg font-black">Supplies Used</h3>
        <p className="text-xs font-bold text-steel-500">Nails and blades logged on the entries in this selection.</p>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[620px] text-left text-sm">
          <thead className="bg-steel-50">
            <tr>
              <th className="p-3">Repairer</th>
              {active.map((supply) => (
                <th key={supply.id} className="p-3">
                  {supply.name}
                  {showCost && headerPrice(supply) && (
                    <span className="block text-xs font-bold normal-case text-steel-400">{headerPrice(supply)}</span>
                  )}
                </th>
              ))}
              {showCost && <th className="p-3">Cost</th>}
            </tr>
          </thead>
          <tbody>
            {people.length === 0 ? (
              <tr className="border-t border-steel-100">
                <td className="p-3 text-steel-400" colSpan={active.length + (showCost ? 2 : 1)}>
                  No supplies logged for this selection.
                </td>
              </tr>
            ) : (
              people.map((person) => (
                <tr key={person.name} className="border-t border-steel-100 even:bg-steel-50">
                  <td className="p-3 font-black">{person.name}</td>
                  {person.counts.map((count, index) => (
                    <td key={active[index].id} className="p-3">{count === 0 ? <span className="text-steel-300">—</span> : wholeNumber(count)}</td>
                  ))}
                  {showCost && <td className="p-3 font-black">{currency(rowCost(person.entries))}</td>}
                </tr>
              ))
            )}
            {people.length > 0 && (
              <tr className="border-t-2 border-steel-900 bg-workshop-100 font-black">
                <td className="p-3">Total</td>
                {totals.map((count, index) => (
                  <td key={active[index].id} className="p-3">{wholeNumber(count)}</td>
                ))}
                {showCost && <td className="p-3">{currency(rowCost(entries))}</td>}
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function BreakdownTable({ title, rows }: { title: string; rows: Array<{ id?: string; palletTypeId?: string; label: string; category?: string; quantity: number; piecePay: number }> }) {  return (
    <div className="overflow-hidden rounded border border-steel-100 bg-white text-steel-900">
      <div className="border-b border-steel-100 p-3">
        <h3 className="text-lg font-black">{title}</h3>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[620px] text-left text-sm">
          <thead className="bg-steel-50">
            <tr>
              <th className="p-3">Type</th>
              <th className="p-3">Category</th>
              <th className="p-3">Quantity</th>
              <th className="p-3">Piece Pay</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => (
              <tr key={row.id ?? row.palletTypeId ?? `${row.label}-${row.category}-${index}`} className="border-t border-steel-100 even:bg-steel-50">
                <td className="p-3 font-black">{row.label}</td>
                <td className="p-3">{row.category ?? ""}</td>
                <td className="p-3">{wholeNumber(row.quantity)}</td>
                <td className="p-3">{currency(row.piecePay)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function FilterSelect({ label, value, onChange, options }: { label: string; value: string; onChange: (value: string) => void; options: Array<{ id: string; name: string }> }) {
  return (
    <Label title={label} icon={<Filter size={17} />}>
      <select className="field" value={value} onChange={(event) => onChange(event.target.value)}>
        {options.map((option) => (
          <option key={option.id} value={option.id}>
            {option.name}
          </option>
        ))}
      </select>
    </Label>
  );
}

function Modal({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  const { t } = useT();
  const contentRef = useRef<HTMLDivElement>(null);

  // Pop the pop-up's content out into its own browser tab: copy the page's
  // stylesheets so it looks the same, and drop in the modal's current HTML
  // (inline data-URL photos come along, so they render there too).
  function openInNewTab() {
    const node = contentRef.current;
    const win = window.open("", "_blank");
    if (!node || !win) return;
    const styles = Array.from(document.querySelectorAll('style, link[rel="stylesheet"]'))
      .map((element) => element.outerHTML)
      .join("");
    win.document.write(
      `<!doctype html><html><head><meta charset="utf-8">` +
        `<meta name="viewport" content="width=device-width, initial-scale=1">` +
        `<title>${escapeHtml(title)}</title>${styles}</head>` +
        `<body class="bg-white text-steel-900"><div class="mx-auto max-w-3xl p-6">` +
        `<h1 class="mb-4 text-2xl font-black">${escapeHtml(title)}</h1>${node.innerHTML}</div></body></html>`
    );
    win.document.close();
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-end bg-steel-900/70 p-0 sm:place-items-center sm:p-4">
      <div className="max-h-[92vh] w-full overflow-y-auto rounded-t bg-white p-4 text-steel-900 shadow-panel sm:max-w-2xl sm:rounded">
        <div className="mb-4 flex items-center justify-between gap-3 border-b border-steel-100 pb-3">
          <h3 className="min-w-0 truncate text-xl font-black">{title}</h3>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={openInNewTab}
              className="flex items-center gap-1.5 rounded bg-steel-100 px-3 py-2 text-sm font-black text-steel-900 hover:bg-steel-200"
            >
              <ExternalLink size={16} />
              <span className="hidden sm:inline">{t("Open in new tab")}</span>
            </button>
            <button type="button" aria-label="Close edit modal" className="touch-target flex w-12 items-center justify-center rounded bg-steel-100 text-steel-900" onClick={onClose}>
              <X size={20} />
            </button>
          </div>
        </div>
        <div ref={contentRef}>{children}</div>
      </div>
    </div>
  );
}

function SaveNotice({ message, error }: { message: string; error: string }) {
  return (
    <div className={classNames("rounded border px-3 py-2 text-sm font-bold", error ? "border-red-200 bg-red-50 text-red-800" : "border-workshop-500/20 bg-workshop-500/10 text-workshop-700")}>
      {error || message}
    </div>
  );
}

function Avatar({ employee, size = "sm" }: { employee?: Partial<Employee>; size?: "sm" | "lg" }) {
  const dimension = size === "lg" ? "h-14 w-14" : "h-10 w-10";
  const initials = employee?.name?.split(" ").map((part) => part[0]).join("").slice(0, 2).toUpperCase() || "MG";

  return (
    <div className={classNames("flex shrink-0 items-center justify-center overflow-hidden rounded bg-safety-400 font-black text-steel-900", dimension)}>
      {employee?.photoDataUrl ? <img src={employee.photoDataUrl} alt="" className="h-full w-full object-cover" /> : initials}
    </div>
  );
}

// The Fleet tab's menu button: the Samsara owl, "Fleet", and a live count of
// trucks / trailers moving right now (lib/fleetHooks), updated every minute.
function FleetNavButton({ active, moving, darkMode, onClick }: { active: boolean; moving: number | null; darkMode: boolean; onClick: () => void }) {
  const owl = active || darkMode ? "white" : "black";
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={`Fleet${moving !== null ? `, ${moving} moving` : ""}`}
      className={classNames("touch-target flex min-w-32 flex-1 items-center justify-center gap-2 rounded px-3 py-2 text-sm font-black lg:min-w-0 lg:px-2", active ? "bg-steel-900 text-white" : "bg-transparent text-inherit")}
    >
      <img src={`/brand/samsara-owl-${owl}.png`} alt="" className="h-[19px] w-auto" />
      <span className="text-left leading-tight">
        Fleet
        <span className={classNames("flex items-center gap-1 text-[11px] font-black", active ? "text-safety-400" : "text-workshop-500")}>
          <span className={classNames("inline-block h-1.5 w-1.5 rounded-full", moving ? "animate-pulse bg-safety-500" : "bg-steel-500")} />
          {moving === null ? "live" : `${moving} moving`}
        </span>
      </span>
    </button>
  );
}

// The Fleet tab: the live Samsara map, big, with the yards and geofence search
// under it (components/FleetMap in "page" layout).
function FleetPage({ darkMode }: { darkMode: boolean }) {
  return (
    <section className={classNames("rounded border p-4", darkMode ? "border-white/10 bg-white/[0.04]" : "border-steel-100 bg-white shadow-panel")}>
      <div className="flex items-end justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-2xl font-black">
            <img src={`/brand/samsara-owl-${darkMode ? "white" : "black"}.png`} alt="" className="h-7 w-auto" />
            Fleet
          </h2>
          <p className={classNames("text-sm", darkMode ? "text-steel-100" : "text-steel-500")}>Live from Samsara · refreshed every minute</p>
        </div>
      </div>
      <FleetMap darkMode={darkMode} layout="page" />
    </section>
  );
}

function NavButton({ icon, label, active, onClick }: { icon: ReactNode; label: string; active: boolean; onClick: () => void }) {
  return (
    <button type="button" className={classNames("touch-target flex min-w-32 flex-1 items-center justify-center gap-2 rounded px-3 py-2 text-sm font-black lg:min-w-0 lg:px-2", active ? "bg-steel-900 text-white" : "bg-transparent text-inherit")} onClick={onClick}>
      {icon}
      {label}
    </button>
  );
}

function AdminTabButton({ label, active, onClick }: { label: string; active: boolean; onClick: () => void }) {
  return (
    <button type="button" className={classNames("touch-target rounded px-4 py-2 font-black", active ? "bg-steel-900 text-white" : "bg-white text-steel-900")} onClick={onClick}>
      {label}
    </button>
  );
}

function IconButton({ label, icon, danger, onClick }: { label: string; icon: ReactNode; danger?: boolean; onClick: () => void }) {
  return (
    <button type="button" aria-label={label} className={classNames("touch-target flex w-12 items-center justify-center rounded text-white", danger ? "bg-red-700" : "bg-steel-900")} onClick={onClick}>
      {icon}
    </button>
  );
}



function Label({ title, icon, children }: { title: string; icon: ReactNode; children: ReactNode }) {
  return (
    <label className="grid gap-1.5">
      <span className="flex items-center gap-1.5 text-sm font-black">
        {icon}
        {title}
      </span>
      {children}
    </label>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded border border-steel-100 bg-white p-3 text-steel-900 shadow-panel">
      <p className="text-xs font-black uppercase text-steel-500">{label}</p>
      <p className="mt-1 text-xl font-black">{value}</p>
    </div>
  );
}

function CloudBrowser({
  entries,
  employees,
  locations,
  palletTypes,
  settings,
  changeLog,
  onViewEntry
}: {
  entries: DailyEntry[];
  employees: Employee[];
  locations: Location[];
  palletTypes: PalletType[];
  settings: PayrollSettings;
  changeLog: ChangeLogEntry[];
  onViewEntry: (entry: DailyEntry) => void;
}) {
  const employeeName = (id: string) => employees.find((employee) => employee.id === id)?.name ?? id;
  const locationName = (id: string) => locations.find((location) => location.id === id)?.name ?? id;
  const palletCount = (entry: DailyEntry) => entry.lines.reduce((sum, line) => sum + line.quantity, 0);

  const byUser = useMemo(() => {
    const groups = new Map<string, DailyEntry[]>();
    for (const entry of entries) {
      const key = entry.submittedBy?.trim() || "Unassigned";
      const list = groups.get(key) ?? [];
      list.push(entry);
      groups.set(key, list);
    }
    return Array.from(groups.entries())
      .map(([user, list]) => ({ user, list }))
      .sort((a, b) => a.user.localeCompare(b.user));
  }, [entries]);

  const totalPallets = entries.reduce((sum, entry) => sum + palletCount(entry), 0);
  const totalDays = new Set(entries.map((entry) => entry.date)).size;

  return (
    <div className="grid gap-4">
      <div>
        <h2 className="text-2xl font-black">Cloud Records</h2>
        <p className="text-sm text-steel-500">Everything saved to the cloud, organized by user and day.</p>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Metric label="Users" value={wholeNumber(byUser.length)} />
        <Metric label="Entries" value={wholeNumber(entries.length)} />
        <Metric label="Days" value={wholeNumber(totalDays)} />
        <Metric label="Pallets" value={wholeNumber(totalPallets)} />
      </div>

      {entries.length === 0 && (
        <div className="rounded border border-steel-100 bg-white p-5 text-center font-bold text-steel-500">
          No cloud records yet. Saved entries will appear here, grouped by who entered them.
        </div>
      )}

      {byUser.map(({ user, list }) => {
        const byDate = new Map<string, DailyEntry[]>();
        for (const entry of [...list].sort((a, b) => b.date.localeCompare(a.date))) {
          const dayList = byDate.get(entry.date) ?? [];
          dayList.push(entry);
          byDate.set(entry.date, dayList);
        }

        return (
          <div key={user} className="rounded border border-steel-100 bg-white p-4 text-steel-900">
            <div className="mb-3 flex items-center gap-2">
              <UserRound size={18} className="text-workshop-700" />
              <h3 className="text-lg font-black">{user}</h3>
              <span className="text-sm font-bold text-steel-500">· {list.length} {list.length === 1 ? "entry" : "entries"}</span>
            </div>

            <div className="grid gap-3">
              {Array.from(byDate.entries()).map(([date, dayEntries]) => {
                const dayPallets = dayEntries.reduce((sum, entry) => sum + palletCount(entry), 0);
                const dayTotal = dayEntries.reduce((sum, entry) => sum + calculateEntry(entry, palletTypes, settings).totalPay, 0);

                return (
                  <div key={date} className="rounded border border-steel-100 bg-steel-50 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <strong className="flex items-center gap-1.5">
                        <CalendarDays size={16} />
                        {date}
                      </strong>
                      <span className="text-sm font-bold text-steel-500">{wholeNumber(dayPallets)} pallets · {currency(dayTotal)}</span>
                    </div>

                    <div className="mt-2 grid gap-2">
                      {dayEntries.map((entry) => {
                        const calc = calculateEntry(entry, palletTypes, settings);
                        return (
                          <button
                            key={entry.id}
                            type="button"
                            onClick={() => onViewEntry(entry)}
                            className="flex flex-wrap items-center justify-between gap-2 rounded border border-steel-100 bg-white px-3 py-2 text-left"
                          >
                            <span className="font-black">{employeeName(entry.employeeId)}</span>
                            <span className="text-sm text-steel-500">
                              {locationName(entry.locationId)} · {entry.shift} · {wholeNumber(palletCount(entry))} pallets · {currency(calc.totalPay)}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}

      <div className="mt-2 rounded border border-steel-100 bg-white p-4 text-steel-900">
        <div className="mb-3 flex items-center gap-2">
          <Clock size={18} className="text-workshop-700" />
          <h3 className="text-lg font-black">Change Log</h3>
          <span className="text-sm font-bold text-steel-500">· profile changes, newest first</span>
        </div>
        {changeLog.length === 0 ? (
          <p className="text-sm font-bold text-steel-500">No changes recorded yet. Edits to repairer profiles will show here.</p>
        ) : (
          <div className="grid gap-2">
            {changeLog.map((log, index) => (
              <div key={log.id ?? index} className="rounded border border-steel-100 bg-steel-50 p-3 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <strong>
                    {log.actor} {log.action} {log.targetName}
                  </strong>
                  <span className="text-xs font-bold text-steel-500">{log.at ? new Date(log.at).toLocaleString() : ""}</span>
                </div>
                {log.summary && <p className="mt-1 text-steel-700">{log.summary}</p>}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

type UserRow = {
  id: string;
  email: string;
  username: string;
  fullName: string;
  role: string;
  active: boolean;
  // Yards this manager may view; empty = all yards.
  allowedYards: string[];
};

const userRoleOptions: Array<{ value: string; label: string }> = [
  { value: "admin", label: "Admin" },
  { value: "supervisor", label: "Manager" },
  { value: "employee", label: "Counter" }
];

// The yards a Manager can be granted access to.
const userYardChoices: Array<{ value: string; label: string }> = defaultLocations
  .filter((location) => location.active)
  .map((location) => ({ value: location.id, label: location.name }));

function allowedYardsLabel(allowedYards: string[]): string {
  if (allowedYards.length === 0 || allowedYards.length === userYardChoices.length) return "All yards";
  return userYardChoices.filter((choice) => allowedYards.includes(choice.value)).map((choice) => choice.label).join(", ");
}

// Checkbox dropdown for picking which yards a manager can view.
function YardAccessPicker({ value, disabled, onChange }: { value: string[]; disabled?: boolean; onChange: (next: string[]) => void }) {
  const [open, setOpen] = useState(false);
  function toggleYard(yardId: string) {
    onChange(value.includes(yardId) ? value.filter((item) => item !== yardId) : [...value, yardId]);
  }
  return (
    <div className="relative">
      <button
        type="button"
        disabled={disabled}
        onClick={() => setOpen((current) => !current)}
        className={classNames("field flex items-center justify-between gap-2 text-left font-black disabled:opacity-50", disabled ? "text-steel-400" : "text-steel-900")}
      >
        <span className="truncate">{allowedYardsLabel(value)}</span>
        <span className="text-steel-400">▾</span>
      </button>
      {open && !disabled && (
        <div className="absolute right-0 z-20 mt-1 w-48 rounded border border-steel-200 bg-white p-1 shadow-panel">
          {userYardChoices.map((choice) => (
            <label key={choice.value} className="flex cursor-pointer items-center gap-2 rounded px-2 py-2 text-sm font-bold text-steel-900 hover:bg-steel-50">
              <input type="checkbox" className="h-4 w-4" checked={value.includes(choice.value)} onChange={() => toggleYard(choice.value)} />
              {choice.label}
            </label>
          ))}
          <p className="px-2 py-1 text-xs font-bold text-steel-400">None checked = all yards</p>
        </div>
      )}
    </div>
  );
}

function UsersAdmin({ onLogChange }: { onLogChange: (targetName: string, summary: string) => void }) {
  const [users, setUsers] = useState<UserRow[]>([]);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState<{ fullName: string; login: string; password: string; role: string; allowedYards: string[] }>({ fullName: "", login: "", password: "", role: "employee", allowedYards: [] });
  // Per-user permissions editor (role + yards + active) staged until "Save".
  const [editingId, setEditingId] = useState<string | null>(null);
  const [permDraft, setPermDraft] = useState<{ role: string; allowedYards: string[]; active: boolean }>({ role: "employee", allowedYards: [], active: true });
  const [savingPerms, setSavingPerms] = useState(false);
  // A password shown once right after it is set (reveal-on-set), with a copy button.
  const [setPassword, setSetPassword] = useState<{ name: string; value: string } | null>(null);
  // Per-user "See password" gate: which user's panel is open, the admin password
  // typed to unlock it, whether we're checking, and the revealed value.
  const [seeFor, setSeeFor] = useState<string | null>(null);
  const [adminPw, setAdminPw] = useState("");
  const [seeBusy, setSeeBusy] = useState(false);
  const [seenPassword, setSeenPassword] = useState<{ id: string; value: string | null } | null>(null);

  function copyText(text: string) {
    navigator.clipboard?.writeText(text).catch(() => undefined);
  }

  // Suggest a readable password like "Pallet-4821".
  function generatePassword() {
    const words = ["Pallet", "Repair", "Forklift", "Lumber", "Stacker", "Yard", "Crew", "Board"];
    const word = words[Math.floor(Math.random() * words.length)];
    const value = `${word}-${Math.floor(1000 + Math.random() * 9000)}`;
    setForm((current) => ({ ...current, password: value }));
  }

  function openSee(user: UserRow) {
    setSeeFor((prev) => (prev === user.id ? null : user.id));
    setAdminPw("");
    setSeenPassword(null);
    setError("");
    setMessage("");
  }

  async function revealPassword(user: UserRow) {
    if (!adminPw) return;
    setSeeBusy(true);
    setError("");
    try {
      const response = await authedFetch(`/api/admin/users/${user.id}/password`, {
        method: "POST",
        body: JSON.stringify({ adminPassword: adminPw })
      });
      const data = await response.json();
      if (!data.ok) {
        setError(data.error ?? "Could not verify your password.");
        return;
      }
      setSeenPassword({ id: user.id, value: (data.password as string | null) ?? null });
      setAdminPw("");
    } catch {
      setError("Could not verify. Try again.");
    } finally {
      setSeeBusy(false);
    }
  }

  function openPermissions(user: UserRow) {
    setEditingId(user.id);
    setPermDraft({ role: user.role, allowedYards: user.allowedYards, active: user.active });
    setError("");
    setMessage("");
  }

  function describePermissions(user: UserRow, draft: { role: string; allowedYards: string[]; active: boolean }): string {
    const roleLabel = (value: string) => userRoleOptions.find((option) => option.value === value)?.label ?? value;
    const parts: string[] = [];
    if (draft.role !== user.role) parts.push(`role ${roleLabel(user.role)} → ${roleLabel(draft.role)}`);
    const beforeYards = draft.role === "supervisor" ? allowedYardsLabel(user.allowedYards) : "All yards";
    const afterYards = draft.role === "supervisor" ? allowedYardsLabel(draft.allowedYards) : "All yards";
    if (afterYards !== beforeYards) parts.push(`yards ${beforeYards} → ${afterYards}`);
    if (draft.active !== user.active) parts.push(draft.active ? "set Active" : "set Inactive");
    return parts.join(", ");
  }

  async function authedFetch(url: string, options: RequestInit = {}) {
    const token = getAccessToken();
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 15000);
    try {
      return await fetch(url, {
        ...options,
        signal: controller.signal,
        headers: { ...(options.headers ?? {}), "Content-Type": "application/json", Authorization: `Bearer ${token}` }
      });
    } finally {
      window.clearTimeout(timer);
    }
  }

  async function load() {
    try {
      const response = await authedFetch("/api/admin/users");
      const data = await response.json();
      if (data.error) {
        setError(data.error);
        return;
      }
      setError("");
      setUsers(data.users ?? []);
    } catch (caught) {
      setError((caught as Error)?.name === "AbortError" ? "Loading users timed out — try again." : "Could not load users.");
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function addUser(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const justSetName = form.fullName || form.login;
      const justSetValue = form.password;
      // Snapshot the form we're submitting; if the admin starts entering the next
      // user during the request, the form object changes and we keep their input.
      const savedForm = form;
      const response = await authedFetch("/api/admin/users", { method: "POST", body: JSON.stringify(form) });
      const data = await response.json();
      if (!data.ok) {
        setError(data.error ?? "Could not add user.");
        return;
      }
      setMessage(`Added ${justSetName}.`);
      setSetPassword({ name: justSetName, value: justSetValue });
      setForm((current) => (current === savedForm ? { fullName: "", login: "", password: "", role: "employee", allowedYards: [] } : current));
      load();
    } catch (caught) {
      setError((caught as Error)?.name === "AbortError" ? "Request timed out — try again." : "Could not add user.");
    } finally {
      setBusy(false);
    }
  }

  async function patchUser(id: string, patch: Record<string, unknown>, successMessage: string) {
    setError("");
    const response = await authedFetch(`/api/admin/users/${id}`, { method: "PATCH", body: JSON.stringify(patch) });
    const data = await response.json();
    if (!data.ok) {
      setError(data.error ?? "Update failed.");
      return;
    }
    setMessage(successMessage);
    load();
  }

  // Save the staged permissions for one user and record it on the cloud audit log.
  async function savePermissions(user: UserRow) {
    const summary = describePermissions(user, permDraft);
    if (!summary) {
      setEditingId(null);
      return;
    }
    setSavingPerms(true);
    setError("");
    try {
      const response = await authedFetch(`/api/admin/users/${user.id}`, {
        method: "PATCH",
        body: JSON.stringify({ role: permDraft.role, allowedYards: permDraft.allowedYards, active: permDraft.active })
      });
      const data = await response.json();
      if (!data.ok) {
        setError(data.error ?? "Could not save permissions.");
        return;
      }
      onLogChange(user.fullName || user.username || user.email, summary);
      setMessage(`Permissions saved for ${user.fullName || user.username} and logged to the cloud.`);
      setEditingId(null);
      load();
    } catch {
      setError("Could not save permissions. Try again.");
    } finally {
      setSavingPerms(false);
    }
  }

  function renameUser(user: UserRow) {
    const name = window.prompt("New name:", user.fullName);
    if (name === null) return;
    patchUser(user.id, { fullName: name }, `Renamed to ${name}.`);
  }

  async function resetPassword(user: UserRow) {
    const password = window.prompt(`New password for ${user.fullName || user.username} (min 6 characters):`);
    if (!password) return;
    setError("");
    const response = await authedFetch(`/api/admin/users/${user.id}`, { method: "PATCH", body: JSON.stringify({ password }) });
    const data = await response.json();
    if (!data.ok) {
      setError(data.error ?? "Update failed.");
      return;
    }
    setMessage(`Password reset for ${user.fullName || user.username}.`);
    setSetPassword({ name: user.fullName || user.username, value: password });
    load();
  }

  async function deleteUser(user: UserRow) {
    if (!window.confirm(`Delete ${user.fullName || user.username}? This permanently removes their login.`)) return;
    setError("");
    const response = await authedFetch(`/api/admin/users/${user.id}`, { method: "DELETE" });
    const data = await response.json();
    if (!data.ok) {
      setError(data.error ?? "Delete failed.");
      return;
    }
    setMessage("User deleted.");
    load();
  }

  return (
    <div className="grid gap-4 text-steel-900">
      <div>
        <h2 className="text-2xl font-black">Users</h2>
        <p className="text-sm text-steel-500">Add logins, rename people, change roles, reset passwords. Admins only.</p>
      </div>

      {(message || error) && (
        <div className={classNames("rounded border p-3 text-sm font-bold", error ? "border-red-200 bg-red-50 text-red-700" : "border-steel-100 bg-workshop-100 text-steel-900")}>
          {error || message}
        </div>
      )}

      {setPassword && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded border border-workshop-500 bg-workshop-100 p-3">
          <div className="min-w-0">
            <p className="text-xs font-black uppercase tracking-wide text-workshop-700">Password for {setPassword.name}</p>
            <p className="font-mono text-xl font-black text-steel-900">{setPassword.value}</p>
            <p className="text-xs font-bold text-steel-500">Share this with them now. You can re-view it later with your admin password.</p>
          </div>
          <div className="flex gap-2">
            <button type="button" className="rounded bg-workshop-500 px-3 py-2 text-sm font-black text-white" onClick={() => copyText(setPassword.value)}>Copy</button>
            <button type="button" className="rounded bg-steel-100 px-3 py-2 text-sm font-black text-steel-700" onClick={() => setSetPassword(null)}>Dismiss</button>
          </div>
        </div>
      )}

      <form onSubmit={addUser} className="grid gap-3 rounded border border-steel-100 bg-white p-4 sm:grid-cols-2 lg:grid-cols-3 lg:items-end">
        <Label title="Full Name" icon={<UserRound size={16} />}>
          <input className="field" value={form.fullName} onChange={(event) => setForm((current) => ({ ...current, fullName: event.target.value }))} placeholder="Madison Smith" />
        </Label>
        <Label title="Username or Email" icon={<UserRound size={16} />}>
          <input className="field" value={form.login} onChange={(event) => setForm((current) => ({ ...current, login: event.target.value }))} placeholder="madison or madison@email.com" autoCapitalize="none" />
        </Label>
        <Label title="Password" icon={<ShieldCheck size={16} />}>
          <div className="flex gap-2">
            <input className="field" value={form.password} onChange={(event) => setForm((current) => ({ ...current, password: event.target.value }))} placeholder="min 6 characters" />
            <button type="button" onClick={generatePassword} className="shrink-0 rounded bg-steel-100 px-3 text-sm font-black text-steel-700">Generate</button>
          </div>
        </Label>
        <Label title="Role" icon={<ShieldCheck size={16} />}>
          <select className="field" value={form.role} onChange={(event) => setForm((current) => ({ ...current, role: event.target.value }))}>
            {userRoleOptions.map((option) => (
              <option key={option.value} value={option.value}>{option.label}</option>
            ))}
          </select>
        </Label>
        <Label title="Manager Yards" icon={<MapPin size={16} />}>
          <YardAccessPicker
            value={form.allowedYards}
            disabled={form.role !== "supervisor"}
            onChange={(next) => setForm((current) => ({ ...current, allowedYards: next }))}
          />
        </Label>
        <button type="submit" disabled={busy} className="touch-target flex items-center justify-center gap-2 rounded bg-workshop-500 px-4 font-black text-white disabled:bg-steel-300">
          <Check size={18} />
          {busy ? "Adding…" : "Add User"}
        </button>
      </form>

      <div className="grid gap-2">
        {users.map((user) => (
          <div key={user.id} className="rounded border border-steel-100 bg-white p-3">
            <div className="grid gap-3 md:grid-cols-[1fr_auto] md:items-center">
              <div className="min-w-0">
                <p className="truncate text-lg font-black">{user.fullName || user.username || user.email}</p>
                <p className="truncate text-sm text-steel-500">
                  {user.email}{user.username ? ` · @${user.username}` : ""}
                  {` · ${userRoleOptions.find((option) => option.value === user.role)?.label ?? user.role}`}
                  {user.role === "supervisor" ? ` · ${allowedYardsLabel(user.allowedYards)}` : ""}
                  {!user.active ? " · Inactive" : ""}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className={classNames("rounded px-3 py-2 text-sm font-black", editingId === user.id ? "bg-steel-900 text-white" : "bg-workshop-100 text-workshop-700")}
                  onClick={() => (editingId === user.id ? setEditingId(null) : openPermissions(user))}
                >
                  {editingId === user.id ? "Close" : "Permissions"}
                </button>
                <button type="button" className="rounded bg-steel-100 px-3 py-2 text-sm font-black text-steel-900" onClick={() => renameUser(user)}>Rename</button>
                <button
                  type="button"
                  className={classNames("rounded px-3 py-2 text-sm font-black", seeFor === user.id ? "bg-steel-900 text-white" : "bg-steel-100 text-steel-900")}
                  onClick={() => openSee(user)}
                >
                  {seeFor === user.id ? "Close" : "See Password"}
                </button>
                <button type="button" className="rounded bg-steel-100 px-3 py-2 text-sm font-black text-steel-900" onClick={() => resetPassword(user)}>Reset Password</button>
                <button type="button" className="rounded bg-red-700 px-3 py-2 text-sm font-black text-white" onClick={() => deleteUser(user)}>Delete</button>
              </div>
            </div>

            {seeFor === user.id && (
              <div className="mt-3 rounded border border-steel-200 bg-steel-50 p-3">
                {seenPassword && seenPassword.id === user.id ? (
                  seenPassword.value ? (
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-xs font-black uppercase tracking-wide text-workshop-700">{user.fullName || user.username || user.email}&apos;s password</p>
                        <p className="font-mono text-xl font-black text-steel-900">{seenPassword.value}</p>
                      </div>
                      <button type="button" className="rounded bg-workshop-500 px-3 py-2 text-sm font-black text-white" onClick={() => copyText(seenPassword.value ?? "")}>Copy</button>
                    </div>
                  ) : (
                    <p className="text-sm font-bold text-steel-600">
                      No viewable password saved for this user — it was set before this feature. Use <span className="font-black">Reset Password</span> once to set a viewable one.
                    </p>
                  )
                ) : (
                  <form
                    className="flex flex-wrap items-end gap-2"
                    onSubmit={(event) => {
                      event.preventDefault();
                      revealPassword(user);
                    }}
                  >
                    <Label title="Re-enter YOUR admin password to view" icon={<ShieldCheck size={16} />}>
                      <input
                        type="password"
                        className="field"
                        value={adminPw}
                        autoComplete="current-password"
                        onChange={(event) => setAdminPw(event.target.value)}
                        placeholder="Your admin password"
                      />
                    </Label>
                    <button type="submit" disabled={seeBusy || !adminPw} className="touch-target rounded bg-steel-900 px-4 text-sm font-black text-white disabled:bg-steel-300">
                      {seeBusy ? "Checking…" : "Reveal"}
                    </button>
                  </form>
                )}
              </div>
            )}

            {editingId === user.id && (
              <div className="mt-3 grid gap-3 rounded border border-steel-100 bg-steel-50 p-3 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_auto_auto] lg:items-end">
                <Label title="Role" icon={<ShieldCheck size={16} />}>
                  <select
                    className="field"
                    value={permDraft.role}
                    onChange={(event) => setPermDraft((current) => ({ ...current, role: event.target.value }))}
                  >
                    {userRoleOptions.map((option) => (
                      <option key={option.value} value={option.value}>{option.label}</option>
                    ))}
                  </select>
                </Label>
                <Label title="Manager Yards" icon={<MapPin size={16} />}>
                  <YardAccessPicker
                    value={permDraft.allowedYards}
                    disabled={permDraft.role !== "supervisor"}
                    onChange={(next) => setPermDraft((current) => ({ ...current, allowedYards: next }))}
                  />
                </Label>
                <Label title="Status" icon={<UserRound size={16} />}>
                  <button
                    type="button"
                    onClick={() => setPermDraft((current) => ({ ...current, active: !current.active }))}
                    className={classNames("field font-black", permDraft.active ? "bg-workshop-100 text-workshop-700" : "bg-steel-200 text-steel-700")}
                  >
                    {permDraft.active ? "Active" : "Inactive"}
                  </button>
                </Label>
                <button
                  type="button"
                  disabled={savingPerms}
                  onClick={() => savePermissions(user)}
                  className="touch-target flex items-center justify-center gap-2 rounded bg-workshop-500 px-4 font-black text-white disabled:bg-steel-300"
                >
                  <Save size={18} />
                  {savingPerms ? "Saving…" : "Save"}
                </button>
              </div>
            )}
          </div>
        ))}
        {users.length === 0 && (
          <div className="rounded border border-steel-100 bg-white p-5 text-center font-bold text-steel-500">No users loaded yet.</div>
        )}
      </div>
    </div>
  );
}
