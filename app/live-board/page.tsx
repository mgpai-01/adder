"use client";

import { GRADE_ORDER, gradeColor, gradeGroupLabel } from "@/lib/gradeTotals";
import { Crown, Expand, LogIn, Maximize2, MapPin, RefreshCw, Repeat, Target, Trophy, X } from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import { employees, locations, palletTypes, palletTypes as defaultPalletTypeList, payrollSettings, shifts, yardPalletIds, yardRank } from "@/lib/data";
import { findPalletType } from "@/lib/payroll";
import { getWeekKey, wholeNumber, withCorrectedDate } from "@/lib/payroll";
import { LanguageProvider, translate, useT, type Language } from "@/lib/i18n";
import type { DailyEntry, PalletType, PayrollSettings, Shift } from "@/lib/types";
import CalendarField, { type DateSelection } from "@/components/CalendarField";

type PeriodMode = "today" | "date" | "current-week" | "previous-week" | "custom-week" | "custom-range";

const refreshInterval = 60_000;
const ROTATE_MS = 30_000;
// How long the rotating board takes to fade out, and then back in with the
// next view, so the switch is a soft cross-fade instead of a hard cut.
const ROTATE_FADE_MS = 600;

function addDays(dateValue: string, days: number) {
  const date = new Date(`${dateValue}T12:00:00`);
  date.setDate(date.getDate() + days);
  return formatLocalDate(date);
}

function getToday() {
  return formatLocalDate(new Date());
}

function formatLocalDate(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function getEmployeeName(employeeId: string) {
  return employees.find((employee) => employee.id === employeeId)?.name ?? employeeId.replaceAll("-", " ");
}

function getLocationName(locationId: string) {
  return locations.find((location) => location.id === locationId)?.name ?? locationId;
}

function quantityForEntry(entry: DailyEntry, palletTypes: PalletType[]) {
  return (entry.lines ?? []).reduce((total, line) => {
    const pallet = findPalletType(palletTypes, line.palletTypeId);
    // Pallet types that no longer exist (unnamed "custom" leftovers) are left
    // off the board entirely, so nothing shows without a real name.
    if (!pallet) return total;
    // QC deductions (quality reductions) subtract from the pallet count.
    if (pallet.category === "QC Deductions") return total - Number(line.quantity || 0);
    return total + Number(line.quantity || 0);
  }, 0);
}

// Just the pallet's name for a matrix column header — the description (e.g.
// "REGULAR", "GRADE B #2", "60x40") without the category word like "STACKER"
// or "OUTSIDE". Falls back to the code when there's no description.
function palletName(palletTypeId: string, palletTypes: PalletType[]) {
  const pallet = findPalletType(palletTypes, palletTypeId);
  if (!pallet) {
    const custom = palletTypeId.match(/^custom[:-]?(.+)$/i);
    if (custom) return `Custom ${custom[1].slice(-4).toUpperCase()}`;
    return palletTypeId.replaceAll("-", " ");
  }
  return (pallet.description ?? "").trim() || pallet.code;
}

// Full name for a pallet type, code plus description (e.g. "3 STACKER ·
// REGULAR"), kept as the column's title so it's available on hover. Pallet
// types no longer in the list (orphaned custom entries whose id looks like
// "custom:ab12cd") get a clean "Custom" label instead of the raw id.
function palletLabel(palletTypeId: string, palletTypes: PalletType[]) {
  const pallet = findPalletType(palletTypes, palletTypeId);
  if (!pallet) {
    const custom = palletTypeId.match(/^custom[:-]?(.+)$/i);
    if (custom) return `Custom ${custom[1].slice(-4).toUpperCase()}`;
    return palletTypeId.replaceAll("-", " ");
  }
  const description = pallet.description && !pallet.code.toUpperCase().includes(pallet.description.toUpperCase()) ? ` · ${pallet.description}` : "";
  return `${pallet.code}${description}`.trim();
}

// The pallet types a yard can make, as board columns — the same per-yard menu
// the entry grid uses (Fontana makes them all; Citrus/Mesa their list), plus
// any active custom pallets. QC deductions and inactive pallets are left out.
// Used so the board shows every product a yard makes, even at 0.
function yardPalletMenu(yardId: string, palletTypes: PalletType[]) {
  const allowed = yardPalletIds[yardId];
  const base = allowed
    ? allowed.map((id) => findPalletType(palletTypes, id)).filter((pallet): pallet is PalletType => Boolean(pallet))
    : palletTypes;
  // Same rule as the entry grid: anything admin-added (not a built-in, not on
  // a yard's fixed list) shows for every yard, whatever its category.
  const builtInIds = new Set(defaultPalletTypeList.map((pallet) => pallet.id));
  const fixedListIds = new Set(Object.values(yardPalletIds).flat());
  const customs = palletTypes.filter(
    (pallet) => pallet.active && (pallet.category === "Custom" || (!builtInIds.has(pallet.id) && !fixedListIds.has(pallet.id)))
  );
  const seen = new Set<string>();
  const menu: { id: string; name: string; label: string }[] = [];
  for (const pallet of [...base, ...customs]) {
    if (!pallet.active || pallet.category === "QC Deductions" || seen.has(pallet.id)) continue;
    seen.add(pallet.id);
    menu.push({ id: pallet.id, name: palletName(pallet.id, palletTypes), label: palletLabel(pallet.id, palletTypes) });
  }
  return menu;
}

function readUrlFilters() {
  if (typeof window === "undefined") {
    return {
      location: "all",
      shift: "all",
      period: "today" as PeriodMode,
      date: getToday(),
      week: getWeekKey(getToday()),
      rangeStart: getToday(),
      rangeEnd: getToday(),
      rotate: false,
      leaders: false
    };
  }

  const params = new URLSearchParams(window.location.search);
  const locationParam = params.get("location") ?? "all";
  const matchedLocation = locations.find((location) => location.name.toLowerCase() === locationParam.toLowerCase() || location.id === locationParam);
  const shiftParam = params.get("shift") ?? "all";
  const periodParam = params.get("period") as PeriodMode | null;
  const dateParam = params.get("date") ?? getToday();
  const weekParam = params.get("week") ?? getWeekKey(getToday());
  const fromParam = params.get("from") ?? getToday();
  const toParam = params.get("to") ?? getToday();
  const rotateParam = params.get("rotate") === "1";

  return {
    rotate: rotateParam,
    leaders: params.get("leaders") === "1",
    location: matchedLocation?.id ?? "all",
    shift: shifts.includes(shiftParam as Shift) ? shiftParam : "all",
    period:
      periodParam ??
      (params.has("from") || params.has("to")
        ? "custom-range"
        : params.has("date")
          ? "date"
          : params.has("week")
            ? "custom-week"
            : "today"),
    date: dateParam,
    week: getWeekKey(weekParam),
    rangeStart: fromParam,
    rangeEnd: toParam
  };
}

function LiveBoardScreen() {
  const initialFilters = useMemo(readUrlFilters, []);
  const [entries, setEntries] = useState<DailyEntry[]>([]);
  const [settings, setSettings] = useState<PayrollSettings>(payrollSettings);
  const [locationFilter, setLocationFilter] = useState(initialFilters.location);
  const [shiftFilter, setShiftFilter] = useState(initialFilters.shift);
  // Which layout the left panel uses, independent of the yard picked: the
  // per-yard production "board" (matrix of people × pallet types) or the
  // "leaderboard" (podium + ranked list).
  const [boardStyle, setBoardStyle] = useState<"board" | "leaderboard">("board");
  // Which panel, if any, is blown up to a full-screen readable overlay.
  const [expanded, setExpanded] = useState<null | "board" | "total" | "goal" | "locations">(null);
  const [periodMode, setPeriodMode] = useState<PeriodMode>(initialFilters.period);
  const [selectedDate, setSelectedDate] = useState(initialFilters.date);
  const [selectedWeek, setSelectedWeek] = useState(initialFilters.week);
  const [rangeStart, setRangeStart] = useState(initialFilters.rangeStart);
  const [rangeEnd, setRangeEnd] = useState(initialFilters.rangeEnd);
  const [now, setNow] = useState(new Date());
  // "Week ⇄ Yesterday": every 30 seconds the board flips between this week's
  // totals and the last work day's, for the TV. Kept in the link (?rotate=1)
  // so a reloaded TV comes back still rotating.
  const [rotate, setRotate] = useState(initialFilters.rotate);
  // Optional third step: the week's leaderboard (?leaders=1).
  const [rotateLeaders, setRotateLeaders] = useState(initialFilters.leaders);
  const [rotatePhase, setRotatePhase] = useState<"week" | "day" | "leaders">("week");
  const [phaseStartedAt, setPhaseStartedAt] = useState(() => Date.now());
  const [rotateFading, setRotateFading] = useState(false);
  useEffect(() => {
    if (!rotate) return;
    setRotatePhase("week");
    setPhaseStartedAt(Date.now());
    setRotateFading(false);
    let swap: number | undefined;
    const timer = window.setInterval(() => {
      // Fade the current view out, swap to the next one while it's hidden,
      // then fade the new one in.
      setRotateFading(true);
      swap = window.setTimeout(() => {
        setRotatePhase((phase) => (phase === "week" ? "day" : phase === "day" && rotateLeaders ? "leaders" : "week"));
        setPhaseStartedAt(Date.now());
        // Let the new view finish laying out and sizing itself (FitWidth
        // measures after render) while it's still hidden, so it fades in
        // already in place instead of jumping mid-fade. A slow TV browser
        // can need a few frames for that.
        swap = window.setTimeout(() => {
          window.requestAnimationFrame(() => window.requestAnimationFrame(() => setRotateFading(false)));
        }, 150);
      }, ROTATE_FADE_MS);
    }, ROTATE_MS);
    return () => {
      window.clearInterval(timer);
      window.clearTimeout(swap);
      setRotateFading(false);
    };
  }, [rotate, rotateLeaders]);
  // Opacity only — the cheapest thing a TV's browser can animate. The layer
  // stays promoted the whole time the board rotates, so the fade doesn't
  // have to re-draw the whole board on its first frame.
  const rotateFadeStyle = {
    transition: `opacity ${ROTATE_FADE_MS}ms ease-in-out`,
    opacity: rotateFading ? 0 : 1,
    willChange: rotate ? "opacity" : undefined
  } as const;
  // Picking any other period turns the rotation off.
  function choosePeriod(mode: PeriodMode) {
    setRotate(false);
    setPeriodMode(mode);
  }
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [cursorHidden, setCursorHidden] = useState(false);
  // The board is shown publicly; default to English with an option to switch to
  // Spanish. The choice is remembered separately from the manager-app language.
  const [language, setLanguage] = useState<Language>("en");
  useEffect(() => {
    const stored = window.localStorage.getItem("mgp-board-language");
    if (stored === "en" || stored === "es") setLanguage(stored);
  }, []);
  function changeLanguage(next: Language) {
    setLanguage(next);
    try {
      window.localStorage.setItem("mgp-board-language", next);
    } catch {
      // ignore storage errors
    }
  }
  const t = (text: string, vars?: Record<string, string | number>) => translate(language, text, vars);
  const dateLocale = language === "es" ? "es-ES" : "en-US";
  const [roster, setRoster] = useState<Record<string, { name: string; photo?: string; locationId?: string; shift?: string; active?: boolean; role?: string }>>({});
  // Real pallet types (admin-configured, from Supabase) so the matrix headers
  // show the actual entry-sheet names instead of raw IDs. Seeded with the
  // built-in defaults until the fetch lands.
  const [palletTypeList, setPalletTypeList] = useState<PalletType[]>(palletTypes);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [scale, setScale] = useState(1);

  useEffect(() => {
    const fit = () => setScale(Math.min(window.innerWidth / 1920, window.innerHeight / 1080));
    fit();
    window.addEventListener("resize", fit);
    document.addEventListener("fullscreenchange", fit);
    return () => {
      window.removeEventListener("resize", fit);
      document.removeEventListener("fullscreenchange", fit);
    };
  }, []);

  async function loadData() {
    // Use the photo-free summary endpoints: the board only needs names and
    // pallet quantities, so pulling the embedded photos every refresh would
    // burn Supabase egress for nothing.
    const boardResponse = await fetch("/api/board", { cache: "no-store" });
    const board = (await boardResponse.json()) as {
      entries: DailyEntry[];
      employees?: Array<{ id: string; name: string; photoDataUrl?: string; locationId?: string; shift?: string; active?: boolean; role?: string }>;
      palletTypes?: PalletType[];
      settings: Partial<PayrollSettings>;
    };
    const entryResult = { entries: board.entries };
    const settingsResult = { settings: board.settings as PayrollSettings };
    const employeesResult = { employees: board.employees };
    const palletTypesResult = { palletTypes: board.palletTypes };
    const rosterMap: Record<string, { name: string; photo?: string; locationId?: string; shift?: string; active?: boolean; role?: string }> = {};
    for (const employee of employeesResult.employees ?? []) {
      rosterMap[employee.id] = {
        name: employee.name,
        photo: employee.photoDataUrl || undefined,
        locationId: employee.locationId,
        shift: employee.shift,
        active: employee.active,
        role: employee.role
      };
    }
    setRoster(rosterMap);
    // Correct dates from the old UTC-rollover bug on read, so the board's day
    // and week totals group by the day the work actually happened.
    setEntries((entryResult.entries ?? []).map(withCorrectedDate));
    setSettings({ ...payrollSettings, ...settingsResult.settings });
    if (palletTypesResult.palletTypes && palletTypesResult.palletTypes.length > 0) setPalletTypeList(palletTypesResult.palletTypes);
    setLastUpdated(new Date());
  }

  useEffect(() => {
    loadData().catch(() => undefined);
    // The TV stays visible so this never skips there, but a live-board tab
    // buried in someone's browser stops polling until it's looked at again.
    const refreshTimer = window.setInterval(() => {
      if (!document.hidden) loadData().catch(() => undefined);
    }, refreshInterval);
    const clockTimer = window.setInterval(() => setNow(new Date()), 1_000);
    const onVisible = () => {
      if (!document.hidden) loadData().catch(() => undefined);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(refreshTimer);
      window.clearInterval(clockTimer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  useEffect(() => {
    const onChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  // Close the expanded panel overlay with the Escape key.
  useEffect(() => {
    if (!expanded) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setExpanded(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [expanded]);

  useEffect(() => {
    let cursorTimer = window.setTimeout(() => setCursorHidden(true), 5_000);
    const showCursor = () => {
      setCursorHidden(false);
      window.clearTimeout(cursorTimer);
      cursorTimer = window.setTimeout(() => setCursorHidden(true), 5_000);
    };
    window.addEventListener("mousemove", showCursor);
    return () => {
      window.clearTimeout(cursorTimer);
      window.removeEventListener("mousemove", showCursor);
    };
  }, []);

  useEffect(() => {
    const params = new URLSearchParams();
    if (locationFilter !== "all") params.set("location", getLocationName(locationFilter));
    if (shiftFilter !== "all") params.set("shift", shiftFilter);
    if (rotate) params.set("rotate", "1");
    if (rotate && rotateLeaders) params.set("leaders", "1");
    if (periodMode !== "today") params.set("period", periodMode);
    if (periodMode === "date") params.set("date", selectedDate);
    if (periodMode === "custom-week") params.set("week", selectedWeek);
    if (periodMode === "custom-range") {
      params.set("from", rangeStart);
      params.set("to", rangeEnd);
    }
    const query = params.toString();
    window.history.replaceState(null, "", query ? `/live-board?${query}` : "/live-board");
  }, [locationFilter, periodMode, selectedDate, selectedWeek, rangeStart, rangeEnd, shiftFilter, rotate, rotateLeaders]);

  // The last work day before today: the latest earlier date anyone in the
  // shown yard and shift has production on (so on a Monday it's Saturday),
  // or plain yesterday when there's none in the last two weeks.
  const lastWorkDay = useMemo(() => {
    const today = getToday();
    const floor = addDays(today, -14);
    let latest = "";
    for (const entry of entries) {
      if (locationFilter !== "all" && entry.locationId !== locationFilter) continue;
      if (shiftFilter !== "all" && entry.shift !== shiftFilter) continue;
      if (entry.date < today && entry.date >= floor && entry.date > latest) latest = entry.date;
    }
    return latest || addDays(today, -1);
  }, [entries, locationFilter, shiftFilter]);
  // What's on screen right now: the chosen period, or the rotation's turn.
  const activePeriod: PeriodMode = rotate ? (rotatePhase === "day" ? "date" : "current-week") : periodMode;
  // While rotating, the leaderboard step shows the ranking and the other
  // steps show the yard board; otherwise the Board / Leaderboard tabs decide.
  const shownStyle: "board" | "leaderboard" = rotate ? (rotatePhase === "leaders" ? "leaderboard" : "board") : boardStyle;
  const activeDate = rotate ? lastWorkDay : selectedDate;

  const filteredEntries = useMemo(() => {
    const today = getToday();
    const currentWeek = getWeekKey(today);
    const previousWeek = addDays(currentWeek, -7);
    const periodMode = activePeriod;
    const selectedDate = activeDate;
    const weekStart = periodMode === "previous-week" ? previousWeek : periodMode === "custom-week" ? selectedWeek : currentWeek;
    const weekEnd = addDays(weekStart, 6);
    // A custom range can be entered in either order; sort the two ends so the
    // earlier date is always the start.
    const [rangeFrom, rangeTo] = rangeStart <= rangeEnd ? [rangeStart, rangeEnd] : [rangeEnd, rangeStart];

    return entries.filter((entry) => {
      if (locationFilter !== "all" && entry.locationId !== locationFilter) return false;
      if (shiftFilter !== "all" && entry.shift !== shiftFilter) return false;
      if (periodMode === "today" && entry.date !== today) return false;
      if (periodMode === "date" && entry.date !== selectedDate) return false;
      if ((periodMode === "current-week" || periodMode === "previous-week" || periodMode === "custom-week") && (entry.date < weekStart || entry.date > weekEnd)) return false;
      if (periodMode === "custom-range" && (entry.date < rangeFrom || entry.date > rangeTo)) return false;
      return true;
    });
  }, [entries, locationFilter, activePeriod, activeDate, selectedWeek, rangeStart, rangeEnd, shiftFilter]);

  const repairerRows = useMemo(() => {
    type Acc = { employeeId: string; name: string; photo?: string; locationId: string; shift: Shift; quantity: number; rejects: number; palletMap: Map<string, { id: string; name: string; label: string; quantity: number }> };
    const totals = new Map<string, Acc>();
    for (const entry of filteredEntries) {
      const row = totals.get(entry.employeeId) ?? {
        employeeId: entry.employeeId,
        name: roster[entry.employeeId]?.name ?? getEmployeeName(entry.employeeId),
        photo: roster[entry.employeeId]?.photo,
        locationId: entry.locationId,
        shift: entry.shift,
        quantity: 0,
        rejects: 0,
        palletMap: new Map<string, { id: string; name: string; label: string; quantity: number }>()
      };
      row.quantity += quantityForEntry(entry, palletTypeList);
      // Tally the specific pallet types this repairer produced (QC deductions
      // aren't pallets they "made", so they're left out of the breakdown).
      for (const line of entry.lines ?? []) {
        const pallet = findPalletType(palletTypeList, line.palletTypeId);
        // Skip QC deductions and any pallet with no name (orphaned customs).
        if (!pallet) continue;
        // Rejects get their own red column on the board, so the crew sees
        // them and the table's totals match the yard total.
        if (pallet.category === "QC Deductions") {
          row.rejects += Number(line.quantity || 0);
          continue;
        }
        const quantity = Number(line.quantity || 0);
        if (!quantity) continue;
        // Columns add up the same way as the Production Grid's "This week's
        // totals": every #1 together, every #2, Regular and Block; cut and
        // custom types keep their own name.
        const group = gradeGroupLabel(palletName(line.palletTypeId, palletTypeList));
        const key = `grade:${group.toLowerCase().replace(/\s+/g, " ")}`;
        const existing = row.palletMap.get(key) ?? { id: key, name: group, label: group, quantity: 0 };
        existing.quantity += quantity;
        row.palletMap.set(key, existing);
      }
      totals.set(entry.employeeId, row);
    }
    return Array.from(totals.values())
      .map(({ palletMap, ...row }) => ({ ...row, pallets: Array.from(palletMap.values()).sort((a, b) => b.quantity - a.quantity) }))
      .sort((a, b) => b.quantity - a.quantity || a.name.localeCompare(b.name));
  }, [filteredEntries, roster, palletTypeList]);

  // Active repairers in the picked yard/shift who haven't made a pallet in
  // this period. The leaderboard lists them under everyone else with 0, so
  // nobody is missing from it.
  const idleRepairers = useMemo(() => {
    const ranked = new Set(repairerRows.map((row) => row.employeeId));
    return Object.entries(roster)
      .filter(([id, person]) =>
        !ranked.has(id) &&
        person.active !== false &&
        (!person.role || person.role === "employee") &&
        person.name.trim() !== "" &&
        (locationFilter === "all" || person.locationId === locationFilter) &&
        (shiftFilter === "all" || person.shift === shiftFilter)
      )
      .map(([id, person]) => ({ employeeId: id, name: person.name, photo: person.photo }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [roster, repairerRows, locationFilter, shiftFilter]);

  const locationRows = useMemo(() => {
    const totals = new Map<string, number>();
    for (const entry of filteredEntries) {
      totals.set(entry.locationId, (totals.get(entry.locationId) ?? 0) + quantityForEntry(entry, palletTypeList));
    }
    return locations
      .filter((location) => locationFilter === "all" || location.id === locationFilter)
      .map((location) => ({ id: location.id, name: location.name, quantity: totals.get(location.id) ?? 0 }))
      .sort((a, b) => b.quantity - a.quantity);
  }, [filteredEntries, locationFilter, palletTypeList]);

  // Each yard as its own column of ranked repairers, for the "All Yards" grid.
  // Fixed location order so tiles don't jump around as counts change live.
  const yardColumns = useMemo(
    () =>
      locations
        .filter((location) => locationFilter === "all" || location.id === locationFilter)
        .map((location) => {
          const rows = repairerRows.filter((row) => row.locationId === location.id);
          return { id: location.id, name: location.name, total: rows.reduce((sum, row) => sum + row.quantity, 0), rows };
        })
        // Fixed yard order: Fontana, then Mesa, then Citrus.
        .sort((a, b) => yardRank(a.id) - yardRank(b.id)),
    [repairerRows, locationFilter]
  );

  const companyTotal = repairerRows.reduce((total, row) => total + row.quantity, 0);
  const goal = Math.max(0, settings.dailyProductionGoal || 4500);
  const goalPercent = goal > 0 ? Math.min(100, Math.round((companyTotal / goal) * 100)) : 0;
  const selectedLocationLabel = locationFilter === "all" ? t("All Locations") : getLocationName(locationFilter);
  const selectedShiftLabel = shiftFilter === "all" ? t("All Shifts") : t("{shift} Shift", { shift: shiftFilter });
  const periodLabel = ((periodMode: PeriodMode, selectedDate: string) =>
    periodMode === "today"
      ? new Intl.DateTimeFormat(dateLocale, { weekday: "long", month: "long", day: "numeric", year: "numeric" }).format(now)
      : periodMode === "date"
        ? new Intl.DateTimeFormat(dateLocale, { weekday: "long", month: "long", day: "numeric", year: "numeric" }).format(new Date(`${selectedDate}T12:00:00`))
        : periodMode === "custom-range"
          ? (() => {
              const [from, to] = rangeStart <= rangeEnd ? [rangeStart, rangeEnd] : [rangeEnd, rangeStart];
              const fmt = new Intl.DateTimeFormat(dateLocale, { month: "short", day: "numeric", year: "numeric" });
              return from === to
                ? fmt.format(new Date(`${from}T12:00:00`))
                : `${fmt.format(new Date(`${from}T12:00:00`))} – ${fmt.format(new Date(`${to}T12:00:00`))}`;
            })()
          : `${periodMode === "previous-week" ? t("Previous Week") : t("Week")} ${t("of {goal}", { goal: new Intl.DateTimeFormat(dateLocale, { month: "long", day: "numeric", year: "numeric" }).format(new Date(`${periodMode === "custom-week" ? selectedWeek : getWeekKey(getToday())}T12:00:00`)) })}`)(activePeriod, activeDate);
  // The big "what am I looking at" tag while rotating, e.g. THIS WEEK or
  // YESTERDAY · WED, DEC 16, with a bar that fills toward the next switch.
  const rotateBadge = rotate ? (
    <RotateBadge
      key={`${rotatePhase}-${phaseStartedAt}`}
      label={
        rotatePhase === "leaders"
          ? `${t("Leaderboard")} · ${t("This Week")}`
          : rotatePhase === "week"
          ? t("This Week")
          : `${lastWorkDay === addDays(getToday(), -1) ? t("Yesterday") : t("Last work day")} · ${new Intl.DateTimeFormat(dateLocale, { weekday: "short", month: "short", day: "numeric" }).format(new Date(`${lastWorkDay}T12:00:00`))}`
      }
      tone={rotatePhase}
    />
  ) : null;

  async function enterFullscreen() {
    await document.documentElement.requestFullscreen?.();
  }

  const maxQuantity = repairerRows[0]?.quantity || 1;
  const clockLabel = now.toLocaleTimeString(dateLocale, { hour: "numeric", minute: "2-digit" });
  const control = "h-11 rounded-xl border border-white/10 bg-white/[0.04] px-3 text-base font-semibold text-white/90 outline-none backdrop-blur";

  // The date box mirrors periodMode so the calendar shows whatever is active,
  // and writing a selection back updates the matching custom mode.
  const boardToday = getToday();
  const boardCurrentWeek = getWeekKey(boardToday);
  const boardPreviousWeek = addDays(boardCurrentWeek, -7);
  const calendarValue: DateSelection =
    periodMode === "date"
      ? { mode: "day", start: selectedDate, end: selectedDate }
      : periodMode === "current-week"
        ? { mode: "week", start: boardCurrentWeek, end: addDays(boardCurrentWeek, 6) }
        : periodMode === "previous-week"
          ? { mode: "week", start: boardPreviousWeek, end: addDays(boardPreviousWeek, 6) }
          : periodMode === "custom-week"
            ? { mode: "week", start: selectedWeek, end: addDays(selectedWeek, 6) }
            : periodMode === "custom-range"
              ? { mode: "range", start: rangeStart, end: rangeEnd }
              : { mode: "day", start: boardToday, end: boardToday };
  const presetButton = (mode: PeriodMode) =>
    `${control} px-4 ${!rotate && periodMode === mode ? "!border-white/40 !bg-white/15 text-white" : ""}`;

  // The podium and ranked list, shared by the left card and the enlarged view.
  const leaderboardView = (
  <div className="flex min-h-0 flex-1 flex-col gap-6">
    <Podium rows={repairerRows.slice(0, 3)} />
    {(repairerRows.length > 3 || idleRepairers.length > 0) && (
      <div className="min-h-0 flex-1 divide-y divide-white/5 overflow-y-auto">
        {repairerRows.slice(3).map((row, position) => {
          const pct = Math.round((row.quantity / maxQuantity) * 100);
          return (
            <div key={row.employeeId} className="flex items-center gap-5 py-3">
              <span className="w-8 text-2xl font-bold tabular-nums text-white/30">{position + 4}</span>
              <BoardAvatar name={row.name} photo={row.photo} size={44} />
              <div className="min-w-0 flex-1">
                <span className="block truncate text-2xl font-bold">{row.name}</span>
                <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-white/5">
                  <div className="h-full rounded-full bg-gradient-to-r from-[#2a6b40] to-[#92d6a1] transition-all duration-700" style={{ width: `${pct}%` }} />
                </div>
              </div>
              <span className="text-3xl font-black tabular-nums">{wholeNumber(row.quantity)}</span>
            </div>
          );
        })}
        {idleRepairers.map((row) => (
          <div key={row.employeeId} className="flex items-center gap-5 py-3 opacity-45">
            <span className="w-8 text-2xl font-bold tabular-nums text-white/30">–</span>
            <BoardAvatar name={row.name} photo={row.photo} size={44} />
            <div className="min-w-0 flex-1">
              <span className="block text-2xl font-bold">{row.name}</span>
              <div className="mt-1.5 h-1.5 w-full rounded-full bg-white/5" />
            </div>
            <span className="text-3xl font-black tabular-nums text-white/60">0</span>
          </div>
        ))}
      </div>
    )}
  </div>
  );

  return (
    <LanguageProvider value={{ language, setLanguage: changeLanguage, t }}>
    <main
      className={`fixed inset-0 flex items-center justify-center overflow-hidden text-white ${cursorHidden ? "cursor-none" : ""} ${rotate ? "board-tv" : ""}`}
      style={{
        fontFamily: "ui-sans-serif, system-ui, -apple-system, 'SF Pro Display', 'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
        background:
          "radial-gradient(rgba(255,255,255,0.045) 1px, transparent 1px) 0 0 / 24px 24px, linear-gradient(180deg, #0b1512 0%, #060d0a 100%)"
      }}
    >
      <div className="board-aurora pointer-events-none absolute inset-0 overflow-hidden">
        <span className="absolute -left-40 -top-32 h-[42rem] w-[42rem] rounded-full bg-[#2a6b40]/30 blur-[130px] [animation:aurora-a_20s_ease-in-out_infinite]" />
        <span className="absolute -bottom-40 -right-40 h-[40rem] w-[40rem] rounded-full bg-[#92d6a1]/18 blur-[130px] [animation:aurora-b_24s_ease-in-out_infinite]" />
        <span className="absolute bottom-0 left-1/3 h-[30rem] w-[30rem] rounded-full bg-[#3f8a55]/15 blur-[120px] [animation:aurora-c_28s_ease-in-out_infinite]" />
      </div>
      <div
        className="relative flex flex-col overflow-hidden"
        style={{ width: 1920, height: 1080, transform: `scale(${scale})`, transformOrigin: "center" }}
      >
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-6 px-10 pt-6">
        <div className="flex items-center gap-4">
          <div className="rounded-2xl border border-white/10 bg-white/5 p-1.5 shadow-lg backdrop-blur">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/logo.svg" alt="Manufacturing Green Products" className="h-16 w-16 rounded-full bg-white" />
          </div>
          <div>
            <div className="flex items-center gap-3">
              <h1 className="text-4xl font-black tracking-tight 2xl:text-5xl">
                {t("Live")} <span className="bg-gradient-to-r from-[#92d6a1] to-[#aef2bc] bg-clip-text text-transparent">{t("Pallet Tracker")}</span>
              </h1>
              <span className="flex items-center gap-1.5 rounded-full border border-[#92d6a1]/40 bg-[#92d6a1]/10 px-3 py-1 text-xs font-bold uppercase tracking-[0.2em] text-[#aef2bc]">
                <span className="h-2 w-2 rounded-full bg-[#92d6a1] [animation:board-pulse-dot_1.6s_ease-in-out_infinite]" />
                {t("Live")}
              </span>
            </div>
            <p className="mt-1.5 text-lg font-medium text-white/50 2xl:text-xl">{periodLabel} · {clockLabel} · {selectedLocationLabel} · {selectedShiftLabel}</p>
            {rotateBadge && <div className="mt-2">{rotateBadge}</div>}
          </div>
        </div>
        <div className="flex items-center gap-2">
          {/* Back to the main Pallet Repair Tracking app (shows the login
              screen when signed out). */}
          <a
            href="/"
            className="flex h-12 items-center gap-2 rounded-xl border border-white/10 bg-white/[0.05] px-4 font-bold text-white/70 backdrop-blur transition-colors hover:text-white"
          >
            <LogIn size={20} />
            <span className="hidden sm:inline">{t("Repair Tracking")}</span>
          </a>
          <div className="flex overflow-hidden rounded-xl border border-white/10 text-sm font-bold">
            {(["en", "es"] as Language[]).map((code) => (
              <button
                key={code}
                type="button"
                onClick={() => changeLanguage(code)}
                className={`px-3 py-2.5 ${language === code ? "bg-gradient-to-r from-[#2a6b40] to-[#3f8a55] text-white" : "bg-white/[0.05] text-white/60 hover:text-white"}`}
              >
                {code.toUpperCase()}
              </button>
            ))}
          </div>
          <button type="button" aria-label="Refresh" className="flex h-12 w-12 items-center justify-center rounded-xl border border-white/10 bg-white/[0.05] text-white/70 backdrop-blur transition-colors hover:text-white" onClick={() => loadData().catch(() => undefined)}>
            <RefreshCw size={20} />
          </button>
          <button type="button" className="flex h-12 items-center gap-2 rounded-xl bg-gradient-to-r from-[#2a6b40] to-[#3f8a55] px-5 font-bold text-white shadow-lg shadow-[#2a6b40]/25 transition-transform hover:scale-[1.03]" onClick={enterFullscreen}>
            <Expand size={20} />
            {t("Fullscreen")}
          </button>
        </div>
      </header>

      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 px-10 pt-4">
        <div className="flex flex-wrap gap-1 rounded-2xl border border-white/10 bg-white/[0.04] p-1.5 backdrop-blur">
          <YardTab active={locationFilter === "all"} onClick={() => setLocationFilter("all")}>{t("All Yards")}</YardTab>
          {locations.map((location) => (
            <YardTab key={location.id} active={locationFilter === location.id} onClick={() => setLocationFilter(location.id)}>
              {location.name}
            </YardTab>
          ))}
        </div>
        {/* Choose how the left panel is shown, for any yard selection. */}
        <div className="flex gap-1 rounded-2xl border border-white/10 bg-white/[0.04] p-1.5 backdrop-blur">
          <YardTab active={boardStyle === "board"} onClick={() => setBoardStyle("board")}>{t("Board")}</YardTab>
          <YardTab active={boardStyle === "leaderboard"} onClick={() => setBoardStyle("leaderboard")}>{t("Leaderboard")}</YardTab>
        </div>
      </div>

      {!isFullscreen && (
        <div className="flex shrink-0 flex-wrap gap-2 px-10 pt-4">
          <select className={control} value={shiftFilter} onChange={(event) => setShiftFilter(event.target.value)}>
            <option className="text-steel-900" value="all">{t("All Shifts")}</option>
            {shifts.map((shift) => <option className="text-steel-900" key={shift} value={shift}>{shift}</option>)}
          </select>
          <button type="button" className={presetButton("today")} onClick={() => choosePeriod("today")}>{t("Today")}</button>
          <button type="button" className={presetButton("current-week")} onClick={() => choosePeriod("current-week")}>{t("Current Week")}</button>
          <button type="button" className={presetButton("previous-week")} onClick={() => choosePeriod("previous-week")}>{t("Previous Week")}</button>
          <button
            type="button"
            title={t("Switch between this week and yesterday every 30 seconds")}
            className={`${control} flex items-center gap-2 px-4 ${rotate ? "!border-[#92d6a1]/60 !bg-[#2a6b40]/50 text-white" : ""}`}
            onClick={() => setRotate((on) => !on)}
          >
            <Repeat size={18} />
            {t("Week ⇄ Yesterday")}
          </button>
          {/* Adds the week's leaderboard as a third step of the rotation. */}
          <button
            type="button"
            className={`${control} flex items-center gap-2 px-4 ${rotate && rotateLeaders ? "!border-[#c3cbff]/60 !bg-[#5b6ee1]/40 text-white" : ""}`}
            onClick={() => {
              const next = !(rotate && rotateLeaders);
              setRotateLeaders(next);
              if (next) setRotate(true);
            }}
          >
            <Crown size={18} />
            {t("+ Leaderboard")}
          </button>
          <CalendarField
            className={`${control} min-w-[12rem]`}
            value={calendarValue}
            onChange={(selection) => {
              setRotate(false);
              if (selection.mode === "day") {
                setSelectedDate(selection.start);
                setPeriodMode("date");
              } else if (selection.mode === "week") {
                setSelectedWeek(getWeekKey(selection.start));
                setPeriodMode("custom-week");
              } else {
                setRangeStart(selection.start);
                setRangeEnd(selection.end);
                setPeriodMode("custom-range");
              }
            }}
          />
        </div>
      )}

      <section className="min-h-0 flex-1 overflow-hidden px-10 pb-5 pt-3">
        <div className="grid h-full gap-6 xl:grid-cols-[1.5fr_0.9fr]" style={rotateFadeStyle}>
          <GlassCard className="flex min-h-0 flex-col" onClick={(shownStyle === "board" || rotate) && repairerRows.length > 0 ? () => setExpanded("board") : undefined}>
            <SectionLabel icon={<Trophy size={22} />}>{shownStyle === "board" ? t("Yards") : t("Ranking")}</SectionLabel>
            {repairerRows.length === 0 ? (
              <EmptyBoardMessage />
            ) : shownStyle === "board" ? (
              <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden">
                {/* One yard picked: it gets the big layout and fills the card.
                    Several: they stack full width, one band each, with the
                    yard's name and total on the left, so each grid has the
                    whole width to grow into instead of a narrow column. */}
                {yardColumns.map((yard) => (
                  <YardColumn
                    key={yard.id}
                    yard={yard}
                    menu={yardPalletMenu(yard.id, palletTypeList)}
                    large={yardColumns.length === 1}
                    stacked={yardColumns.length > 1}
                  />
                ))}
              </div>
            ) : (
              leaderboardView
            )}
          </GlassCard>

          <div className="grid min-h-0 grid-rows-[auto_auto_1fr] gap-5">
            <ClickCard onClick={() => setExpanded("total")}>
              <GrandTotal total={companyTotal} />
            </ClickCard>
            <ClickCard onClick={() => setExpanded("goal")}>
              <GoalTracker actual={companyTotal} goal={goal} percent={goalPercent} />
            </ClickCard>
            <GlassCard className="flex min-h-0 flex-col" onClick={locationRows.length > 0 ? () => setExpanded("locations") : undefined}>
              <SectionLabel icon={<MapPin size={22} />}>{t("Location Totals")}</SectionLabel>
              <div
                className="grid min-h-0 flex-1 gap-3 overflow-hidden"
                style={{ gridTemplateRows: `repeat(${Math.max(locationRows.length, 1)}, minmax(0, 1fr))` }}
              >
                {locationRows.map((location) => {
                  const pct = Math.round((location.quantity / (locationRows[0]?.quantity || 1)) * 100);
                  return (
                    <div key={location.id} className="flex min-h-0 flex-col justify-center rounded-2xl border border-white/10 bg-white/[0.03] px-6 py-3">
                      <div className="flex items-center justify-between">
                        <span className="text-3xl font-bold">{location.name}</span>
                        <span className="text-4xl font-black tabular-nums text-[#aef2bc]">{wholeNumber(location.quantity)}</span>
                      </div>
                      <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-white/5">
                        <div className="h-full rounded-full bg-gradient-to-r from-[#2a6b40] to-[#92d6a1] transition-all duration-700" style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                  );
                })}
                {locationRows.length === 0 && <EmptyBoardMessage />}
              </div>
            </GlassCard>
          </div>
        </div>
      </section>

      <footer className="flex shrink-0 items-center justify-between border-t border-white/10 bg-black/30 px-10 py-2.5 text-sm font-medium text-white/40 backdrop-blur-xl">
        <span>{t("Live · auto-refresh")}</span>
        <span>{lastUpdated ? t("Last updated {time}", { time: lastUpdated.toLocaleTimeString(dateLocale, { hour: "numeric", minute: "2-digit", second: "2-digit" }) }) : t("Loading…")}</span>
      </footer>
      </div>

      {/* Full-screen, easy-to-read blow-up of whichever panel was clicked.
          Rendered outside the scaled canvas so the text is at real size.
          Esc or the X closes it. */}
      {expanded && (
        <div className="fixed inset-0 z-50 flex flex-col bg-[#0b1512]" role="dialog" aria-modal="true">
          <div className="flex shrink-0 items-center justify-between gap-4 border-b border-white/10 px-8 py-5">
            <div className="min-w-0">
              <h2 className="flex items-center gap-4 text-3xl font-black">
                <span style={{ transition: rotateFadeStyle.transition, opacity: rotateFadeStyle.opacity }}>{expanded === "board" ? (shownStyle === "leaderboard" ? t("Leaderboard") : t("Yards")) : expanded === "total" ? t("Company Total") : expanded === "goal" ? t("Today's Goal") : t("Location Totals")}</span>
                {rotateBadge}
              </h2>
              <p className="mt-1 truncate text-base font-medium text-white/45">{periodLabel} · {selectedLocationLabel} · {selectedShiftLabel}</p>
            </div>
            <button
              type="button"
              onClick={() => setExpanded(null)}
              aria-label={t("Close (Esc)")}
              title={t("Close (Esc)")}
              className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl border border-white/10 bg-white/[0.06] text-white/70 transition-colors hover:bg-white/15 hover:text-white"
            >
              <X size={28} />
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-auto p-8" style={rotateFadeStyle}>
            {expanded === "board" && shownStyle === "leaderboard" && (
              <div className="h-full min-h-[480px]">
                {/* Laid out at a fixed width, then grown to fill the TV. */}
                <FitWidth fill>
                  <div className="flex w-[1100px] flex-col pt-5">{leaderboardView}</div>
                </FitWidth>
              </div>
            )}
            {expanded === "board" && shownStyle === "board" && (
              <div className="flex h-full min-h-[480px] flex-col gap-6">
                {/* Only yards with production take TV space; if none has any
                    yet, they all show with their "No production yet". */}
                {(yardColumns.some((yard) => yard.total !== 0) ? yardColumns.filter((yard) => yard.total !== 0) : yardColumns).map((yard) => (
                  <YardColumn key={yard.id} yard={yard} menu={yardPalletMenu(yard.id, palletTypeList)} large />
                ))}
              </div>
            )}
            {expanded === "total" && (
              <div className="flex h-full flex-col items-center justify-center text-center">
                <p className="text-3xl font-black uppercase tracking-[0.3em] text-[#aef2bc]">{t("Company Total")}</p>
                <p className="mt-4 bg-gradient-to-b from-white to-[#bdecca] bg-clip-text text-[16rem] font-black leading-none tabular-nums text-transparent">{wholeNumber(companyTotal)}</p>
                <p className="mt-4 text-3xl font-bold uppercase tracking-[0.3em] text-white/45">{t("Pallets")}</p>
              </div>
            )}
            {expanded === "goal" && (
              <div className="flex h-full flex-col items-center justify-center text-center">
                <p className="text-3xl font-black uppercase tracking-[0.3em] text-[#92d6a1]">{t("Today's Goal")}</p>
                <p className="mt-4 text-[14rem] font-black leading-none tabular-nums">{goalPercent}%</p>
                <p className="mt-2 text-4xl font-bold text-white/60">{wholeNumber(companyTotal)} {t("of {goal}", { goal: wholeNumber(goal) })}</p>
              </div>
            )}
            {expanded === "locations" && (
              <div className="mx-auto flex max-w-4xl flex-col gap-5">
                {locationRows.map((location) => (
                  <div key={location.id} className="flex items-center justify-between rounded-3xl border border-white/10 bg-white/[0.03] px-10 py-8">
                    <span className="text-5xl font-bold">{location.name}</span>
                    <span className="text-6xl font-black tabular-nums text-[#aef2bc]">{wholeNumber(location.quantity)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </main>
    </LanguageProvider>
  );
}

function useCountUp(value: number, duration = 900) {
  const [display, setDisplay] = useState(value);
  const previous = useRef(value);
  useEffect(() => {
    const start = previous.current;
    const end = value;
    if (start === end) return;
    let frame = 0;
    const startTime = performance.now();
    const tick = (time: number) => {
      const progress = Math.min(1, (time - startTime) / duration);
      const eased = 1 - Math.pow(1 - progress, 3);
      setDisplay(Math.round(start + (end - start) * eased));
      if (progress < 1) frame = requestAnimationFrame(tick);
      else previous.current = end;
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [value, duration]);
  return display;
}

function GlassCard({ children, className = "", onClick }: { children: ReactNode; className?: string; onClick?: () => void }) {
  return (
    <div
      onClick={onClick}
      className={`group relative overflow-hidden rounded-3xl border border-white/10 bg-white/[0.045] p-7 shadow-[0_14px_50px_rgba(0,0,0,0.5)] backdrop-blur-xl ${onClick ? "cursor-pointer transition-colors hover:border-white/25" : ""} ${className}`}
    >
      <span className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-white/25 to-transparent" />
      {onClick && <span className="pointer-events-none absolute right-4 top-4 z-10 text-white/25 transition-colors group-hover:text-white/70"><Maximize2 size={18} /></span>}
      {children}
    </div>
  );
}

// Wraps a self-styled card (Grand Total, Goal) to make the whole thing click to
// expand, with a hover cue and a corner expand icon.
function ClickCard({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <div onClick={onClick} className="group relative cursor-pointer rounded-3xl transition hover:brightness-110">
      {children}
      <span className="pointer-events-none absolute right-4 top-4 z-10 text-white/25 transition-colors group-hover:text-white/70"><Maximize2 size={18} /></span>
    </div>
  );
}

function SectionLabel({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <div className="mb-6 flex items-center gap-2.5">
      <span className="text-[#92d6a1]">{icon}</span>
      <h2 className="text-xl font-black uppercase tracking-[0.2em] text-white/80">{children}</h2>
    </div>
  );
}

function YardTab({ active, onClick, children }: { active: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-xl px-5 py-2.5 text-lg font-bold transition-colors ${
        active ? "bg-gradient-to-r from-[#2a6b40] to-[#3f8a55] text-white shadow" : "text-white/55 hover:text-white"
      }`}
    >
      {children}
    </button>
  );
}

// Shows which period the rotating board is on, with a thin bar that fills
// over the 30 seconds until it switches. Remounted on every switch (key) so
// the bar starts over.
function RotateBadge({ label, tone }: { label: string; tone: "week" | "day" | "leaders" }) {
  const day = tone === "day";
  const leaders = tone === "leaders";
  return (
    <span
      className={`relative inline-flex items-center overflow-hidden rounded-xl px-4 py-1.5 text-xl font-black uppercase tracking-wide ${
        day
          ? "bg-[#c98a2b]/25 text-[#ffd58a] ring-1 ring-[#ffd58a]/50"
          : leaders
            ? "bg-[#5b6ee1]/25 text-[#c3cbff] ring-1 ring-[#c3cbff]/50"
            : "bg-[#2a6b40]/40 text-[#aef2bc] ring-1 ring-[#92d6a1]/50"
      }`}
    >
      {label}
      <span
        className={`absolute bottom-0 left-0 h-[3px] ${day ? "bg-[#ffd58a]" : leaders ? "bg-[#c3cbff]" : "bg-[#92d6a1]"}`}
        style={{ animation: `board-rotate-fill ${ROTATE_MS}ms linear forwards` }}
      />
    </span>
  );
}

type BoardRow = { employeeId: string; name: string; photo?: string; locationId: string; shift: Shift; quantity: number; rejects?: number; pallets?: { id: string; name: string; label: string; quantity: number }[] };

// Scales its content down uniformly so it always fits the available width —
// like "fit to page". The inner table is laid out at its natural size (each
// column just wide enough for its longest whole word, so nothing ever breaks
// mid-word), then zoomed to fit. On a wide board display the zoom stays at 1
// (full size); on a narrow laptop window everything shrinks together instead
// of scrolling sideways or squishing letters.
function FitWidth({ children, fill = false }: { children: ReactNode; fill?: boolean }) {
  const outerRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  const [height, setHeight] = useState<number | undefined>(undefined);
  const [offset, setOffset] = useState(0);

  useEffect(() => {
    const outer = outerRef.current;
    const inner = innerRef.current;
    if (!outer || !inner) return;
    const measure = () => {
      // transform: scale does not affect layout, so the inner element's
      // natural size is stable no matter the current scale — measure it, then
      // shrink to fit the container width (never enlarge past full size).
      const natural = inner.scrollWidth;
      const available = outer.clientWidth;
      if (fill) {
        // TV mode: grow (up to 4×) until the grid fills the box's width or
        // height, whichever runs out first, and center it across.
        const naturalHeight = inner.scrollHeight;
        const byWidth = natural > 0 ? available / natural : 1;
        const byHeight = naturalHeight > 0 ? outer.clientHeight / naturalHeight : 1;
        // Grow to fill, but never shrink below fitting the width: a yard
        // with a long crew list scrolls instead of turning unreadable.
        const next = Math.max(Math.min(4, byWidth, byHeight), Math.min(1, byWidth));
        setScale(next);
        setOffset(Math.max(0, (available - natural * next) / 2));
        setHeight(naturalHeight * next);
        return;
      }
      const next = natural > 0 ? Math.min(1, available / natural) : 1;
      setScale(next);
      // The scaled element still reserves its unscaled height in layout, so
      // reserve only the visible (scaled) height to avoid a gap below.
      setHeight(inner.scrollHeight * next);
    };
    measure();
    // Only the container's width matters; observing the inner element would
    // feed back on itself. Re-measure on the next frame too, once fonts settle.
    const observer = new ResizeObserver(measure);
    observer.observe(outer);
    const raf = requestAnimationFrame(measure);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(raf);
    };
  }, [children, fill]);

  return (
    <div ref={outerRef} className={fill ? "h-full w-full overflow-y-auto overflow-x-hidden" : "w-full overflow-hidden"} style={fill ? undefined : { height }}>
      {/* In fill mode this holds the scaled height, so a too-tall grid scrolls. */}
      <div style={fill ? { height, overflow: "hidden" } : undefined}>
        <div ref={innerRef} className="w-max" style={{ transformOrigin: "top left", transform: `translateX(${offset}px) scale(${scale})` }}>
          {children}
        </div>
      </div>
    </div>
  );
}

function YardColumn({ yard, menu, large = false, stacked = false }: { yard: { id: string; name: string; total: number; rows: BoardRow[] }; menu: { id: string; name: string; label: string }[]; large?: boolean; stacked?: boolean }) {
  const { t } = useT();
  // Columns are this yard's full pallet menu (so every product shows, even ones
  // nobody made yet), then produced quantities are folded in. Any produced
  // pallet that isn't in the menu is still added so nothing is lost.
  const columnMap = new Map<string, { id: string; label: string; name: string; total: number }>();
  void menu;
  for (const row of yard.rows) {
    for (const pallet of row.pallets ?? []) {
      const column = columnMap.get(pallet.id) ?? { id: pallet.id, label: pallet.label, name: pallet.name, total: 0 };
      column.total += pallet.quantity;
      columnMap.set(pallet.id, column);
    }
  }
  // Pallet types nobody made in this period are left out, on the board and
  // the expanded (TV) view: a column of dots only takes room from the
  // numbers that matter. A type shows up as soon as someone makes one.
  const columns = Array.from(columnMap.values())
    .filter((column) => column.total !== 0)
    .sort((a, b) => {
      const rank = (label: string) => {
        const index = GRADE_ORDER.indexOf(label);
        return index === -1 ? GRADE_ORDER.length : index;
      };
      return rank(a.name) - rank(b.name) || b.total - a.total;
    });
  const producedTotal = columns.reduce((sum, column) => sum + column.total, 0);

  // Two sizes: the compact board tile, and a big, easy-to-read version used
  // when the panel is expanded full-screen. The table uses a fixed layout so
  // every pallet column shares the width evenly and the whole matrix shrinks
  // to fit the window — no sideways scrolling — while long header names wrap
  // onto as many lines as they need.
  const s = large
    ? { card: "p-6", head: "pb-3 text-base", nameW: "", name: "whitespace-nowrap py-3 pr-6 text-xl", num: "px-3 py-3 text-2xl", rowTotal: "py-3 pl-3 text-2xl", yardName: "text-4xl", yardTotal: "text-5xl", palletsLbl: "text-base", footLabel: "pt-3 pr-3 text-base", footNum: "px-3 pt-3 text-2xl", footTotal: "pt-3 pl-3 text-2xl" }
    : { card: "p-3", head: "pb-1.5 text-[10px]", nameW: "", name: "whitespace-nowrap py-1 pr-3 text-xs", num: "px-0.5 py-1 text-xs", rowTotal: "py-1 pl-1 text-sm", yardName: "text-xl", yardTotal: "text-2xl", palletsLbl: "text-xs", footLabel: "pt-1.5 pr-1 text-[10px]", footNum: "px-0.5 pt-1.5 text-xs", footTotal: "pt-1.5 pl-1 text-sm" };

  if (stacked) {
    return (
      <div className="flex min-h-0 flex-1 gap-4 rounded-2xl border border-white/10 bg-white/[0.03] p-3">
        <div className="flex w-[150px] shrink-0 flex-col justify-center border-r border-white/10 pr-4">
          <span className="text-2xl font-black leading-tight">{yard.name}</span>
          <span className="mt-1 text-4xl font-black leading-none tabular-nums text-[#aef2bc]">{wholeNumber(yard.total)}</span>
          <span className="mt-1 text-xs font-bold uppercase tracking-wide text-white/35">{t("pallets")}</span>
        </div>
        <div className="flex min-h-0 min-w-0 flex-1 items-center">
          {yard.rows.length === 0 || columns.length === 0 ? (
            <p className="w-full text-center text-lg font-semibold text-white/30">{t("No production yet")}</p>
          ) : (
            <div className="h-full w-full overflow-hidden">
              <MatrixTable large={false} s={s} columns={columns} rows={yard.rows} producedTotal={producedTotal} t={t} />
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className={`flex min-h-0 flex-col rounded-2xl border border-white/10 bg-white/[0.03] ${s.card} ${large ? "flex-1" : ""}`}>
      <div className="mb-2 flex items-end justify-between gap-2 border-b border-white/10 pb-2">
        <span className={`font-black leading-tight ${s.yardName}`}>{yard.name}</span>
        <div className="flex shrink-0 items-baseline gap-1.5">
          <span className={`font-black tabular-nums text-[#aef2bc] ${s.yardTotal}`}>{wholeNumber(yard.total)}</span>
          <span className={`font-bold uppercase tracking-wide text-white/35 ${s.palletsLbl}`}>{t("pallets")}</span>
        </div>
      </div>
      {yard.rows.length === 0 || columns.length === 0 ? (
        <p className="pt-8 text-center text-lg font-semibold text-white/30">{t("No production yet")}</p>
      ) : (
        <div className="min-h-0 flex-1 overflow-hidden">
          <MatrixTable large={large} s={s} columns={columns} rows={yard.rows} producedTotal={producedTotal} t={t} />
        </div>
      )}
    </div>
  );
}

// The repairer × pallet-type grid. On the expanded (large) view it is laid out
// at its natural size — each column only as wide as its longest whole word, so
// names wrap between words and never break mid-word — and wrapped in FitWidth
// so the whole grid scales down to fit the window with no sideways scrolling.
// The compact board tile uses a fixed layout that fills its small tile.
function MatrixTable({
  large,
  s,
  columns,
  rows,
  producedTotal,
  t
}: {
  large: boolean;
  s: Record<string, string>;
  columns: { id: string; label: string; name: string; total: number }[];
  rows: BoardRow[];
  producedTotal: number;
  t: (key: string, vars?: Record<string, string | number>) => string;
}) {
  // Natural layout in both sizes: each column is only as wide as its longest
  // whole word, so names wrap between words and never break mid-letter. The
  // whole grid is then scaled by FitWidth to fit its container.
  const rejectTotal = rows.reduce((sum, row) => sum + (row.rejects ?? 0), 0);
  const showRejects = rejectTotal > 0;
  const headCap = large ? "mx-auto max-w-[7.5rem]" : "mx-auto max-w-[3.75rem]";
  const table = (
    <table className="border-collapse">
      <thead>
        <tr>
          <th className={`${s.nameW} pr-3 text-left align-bottom font-black uppercase tracking-wide text-white/50 ${s.head}`}>{t("Repairer")}</th>
          {columns.map((column) => {
            // Header shows the pallet code on top (small) and its name below,
            // wrapping between words onto as many lines as it needs.
            const [code, ...rest] = column.label.split(" · ");
            const name = rest.join(" · ") || column.name;
            const hasCode = name && code && code !== name;
            return (
              <th key={column.id} title={column.label} className={`${large ? "px-2" : "px-1"} align-bottom text-center font-bold text-white/60 ${s.head}`}>
                {/* Cap the width so long names wrap onto a few lines (keeps the
                    table compact so it scales up larger) without ever breaking
                    a word mid-way. */}
                <div className={`leading-tight ${headCap}`}>
                  {hasCode && <span className="block font-black uppercase tracking-wide text-white/35" style={{ fontSize: "0.72em" }}>{code}</span>}
                  <span className="block whitespace-normal">
                    <span
                      className="mr-1.5 inline-block rounded-full align-middle"
                      style={{ width: "0.55em", height: "0.55em", background: gradeColor(name || code) ?? "rgba(255,255,255,0.35)" }}
                    />
                    {name || code}
                  </span>
                </div>
              </th>
            );
          })}
          {showRejects && (
            <th className={`${large ? "px-3" : "px-1"} align-bottom text-center font-black uppercase tracking-wide text-[#ff8a80] ${s.head}`}>{t("Rejects")}</th>
          )}
          <th className={`pl-3 text-right align-bottom font-black uppercase tracking-wide text-[#aef2bc] ${s.head}`}>{t("Total")}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => {
          const lookup = new Map((row.pallets ?? []).map((pallet) => [pallet.id, pallet.quantity]));
          const rowTotal = (row.pallets ?? []).reduce((sum, pallet) => sum + pallet.quantity, 0) - (row.rejects ?? 0);
          return (
            <tr key={row.employeeId} className="border-t border-white/5">
              <td className={`${s.nameW} text-left font-bold leading-tight ${s.name}`}>{row.name}</td>
              {columns.map((column) => {
                const quantity = lookup.get(column.id) ?? 0;
                return (
                  <td key={column.id} className={`whitespace-nowrap text-center tabular-nums ${s.num}`}>
                    {quantity ? <span className="text-white/85">{wholeNumber(quantity)}</span> : <span className="text-white/15">·</span>}
                  </td>
                );
              })}
              {showRejects && (
                <td className={`whitespace-nowrap text-center tabular-nums ${s.num}`}>
                  {row.rejects ? (
                    // A red badge, so whoever got rejects sees it from across the yard.
                    <span className="inline-block rounded-md bg-[#d64545]/25 px-[0.45em] font-black text-[#ff8a80] ring-1 ring-[#ff8a80]/50">−{wholeNumber(row.rejects)}</span>
                  ) : (
                    <span className="text-white/15">·</span>
                  )}
                </td>
              )}
              <td className={`whitespace-nowrap text-right font-black tabular-nums ${s.rowTotal}`}>{wholeNumber(rowTotal)}</td>
            </tr>
          );
        })}
      </tbody>
      <tfoot>
        <tr className="border-t-2 border-white/15">
          <td className={`text-left font-black uppercase tracking-wide text-white/60 ${s.footLabel}`}>{t("Total")}</td>
          {columns.map((column) => (
            <td key={column.id} className={`whitespace-nowrap text-center font-black tabular-nums text-[#aef2bc] ${s.footNum}`}>{wholeNumber(column.total)}</td>
          ))}
          {showRejects && (
            <td className={`whitespace-nowrap text-center font-black tabular-nums text-[#ff8a80] ${s.footNum}`}>−{wholeNumber(rejectTotal)}</td>
          )}
          <td className={`whitespace-nowrap text-right font-black tabular-nums text-[#aef2bc] ${s.footTotal}`}>{wholeNumber(producedTotal - rejectTotal)}</td>
        </tr>
      </tfoot>
    </table>
  );

  return <FitWidth fill>{table}</FitWidth>;
}

function Podium({ rows }: { rows: BoardRow[] }) {
  const [first, second, third] = rows;
  const order: Array<{ row?: BoardRow; rank: number }> = [
    { row: second, rank: 2 },
    { row: first, rank: 1 },
    { row: third, rank: 3 }
  ];
  return (
    <div className="grid grid-cols-3 items-end gap-5">
      {order.map((slot, index) => (slot.row ? <PodiumCard key={slot.row.employeeId} row={slot.row} rank={slot.rank} /> : <div key={index} />))}
    </div>
  );
}

function PodiumCard({ row, rank }: { row: BoardRow; rank: number }) {
  const { t } = useT();
  const isFirst = rank === 1;
  return (
    <div
      style={isFirst ? { animation: "board-glow 3.4s ease-in-out infinite" } : undefined}
      className={`board-glow-card relative flex flex-col items-center rounded-3xl border text-center backdrop-blur-xl ${
        isFirst
          ? "border-[#92d6a1]/50 bg-gradient-to-b from-[#92d6a1]/[0.16] to-white/[0.02] px-6 pb-8 pt-9"
          : "border-white/10 bg-white/[0.05] px-5 pb-6 pt-8"
      }`}
    >
      <span className={`absolute -top-3.5 rounded-full border px-3 py-1 text-xs font-black uppercase tracking-[0.2em] ${isFirst ? "border-[#92d6a1]/50 bg-[#0c1512] text-[#aef2bc]" : "border-white/15 bg-[#0c1512] text-white/50"}`}>
        {rank === 1 ? t("Leader") : rank === 2 ? t("2nd") : t("3rd")}
      </span>
      {isFirst && <Crown size={30} className="mb-1 text-[#aef2bc]" />}
      <BoardAvatar name={row.name} photo={row.photo} size={isFirst ? 104 : 80} ring />
      <span className={`mt-4 w-full font-bold leading-tight ${isFirst ? "text-3xl" : "text-2xl"}`}>{row.name}</span>
      <span className={`mt-1 font-black tabular-nums ${isFirst ? "bg-gradient-to-b from-white to-[#aef2bc] bg-clip-text text-7xl text-transparent" : "text-6xl text-[#aef2bc]"}`}>{wholeNumber(row.quantity)}</span>
      <span className="text-sm font-bold uppercase tracking-[0.2em] text-white/35">{t("pallets")}</span>
    </div>
  );
}

function GrandTotal({ total }: { total: number }) {
  const { t } = useT();
  const shown = useCountUp(total);
  return (
    <div className="relative overflow-hidden rounded-3xl border border-[#92d6a1]/25 bg-gradient-to-b from-[#92d6a1]/[0.12] to-white/[0.02] p-6 text-center shadow-[0_14px_50px_rgba(0,0,0,0.45)] backdrop-blur-xl">
      <span className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-[#92d6a1]/40 to-transparent" />
      <span className="pointer-events-none absolute left-1/2 top-1/2 h-40 w-40 -translate-x-1/2 -translate-y-1/3 rounded-full bg-[#92d6a1]/20 blur-3xl" />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/logo.svg" alt="" className="pointer-events-none absolute -right-10 -top-10 h-40 w-40 opacity-[0.05]" />
      <span className="relative text-sm font-black uppercase tracking-[0.25em] text-[#aef2bc]">{t("Company Total")}</span>
      <p className="relative mt-2 bg-gradient-to-b from-white to-[#bdecca] bg-clip-text text-7xl font-black tabular-nums text-transparent">{wholeNumber(shown)}</p>
      <span className="relative mt-1 block text-base font-bold uppercase tracking-[0.2em] text-white/45">{t("Pallets")}</span>
    </div>
  );
}

function GoalTracker({ actual, goal, percent }: { actual: number; goal: number; percent: number }) {
  const { t } = useT();
  const radius = 56;
  const circumference = 2 * Math.PI * radius;
  return (
    <div className="relative overflow-hidden rounded-3xl border border-white/10 bg-white/[0.045] p-6 shadow-[0_14px_50px_rgba(0,0,0,0.45)] backdrop-blur-xl">
      <span className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-white/25 to-transparent" />
      <div className="flex items-center gap-2.5">
        <Target size={22} className="text-[#92d6a1]" />
        <h2 className="text-xl font-black uppercase tracking-[0.2em] text-white/80">{t("Today's Goal")}</h2>
      </div>
      <div className="mt-4 flex items-center justify-center gap-8">
        <div className="relative h-36 w-36">
          <svg viewBox="0 0 130 130" className="h-full w-full -rotate-90">
            <defs>
              <linearGradient id="goalGrad" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0" stopColor="#2a6b40" />
                <stop offset="1" stopColor="#aef2bc" />
              </linearGradient>
            </defs>
            <circle cx="65" cy="65" r={radius} fill="none" stroke="rgba(255,255,255,0.07)" strokeWidth="9" />
            <circle cx="65" cy="65" r={radius} fill="none" stroke="url(#goalGrad)" strokeWidth="9" strokeLinecap="round" strokeDasharray={circumference} strokeDashoffset={circumference * (1 - percent / 100)} className="transition-all duration-700" style={{ filter: "drop-shadow(0 0 6px rgba(146,214,161,0.45))" }} />
          </svg>
          <div className="absolute inset-0 flex items-center justify-center">
            <span className="text-5xl font-black tabular-nums">{percent}%</span>
          </div>
        </div>
        <div className="text-right">
          <p className="text-4xl font-black tabular-nums">{wholeNumber(actual)}</p>
          <p className="text-base font-semibold text-white/40">{t("of {goal}", { goal: wholeNumber(goal) })}</p>
        </div>
      </div>
    </div>
  );
}

function BoardAvatar({ name, photo, size = 56, ring = false }: { name: string; photo?: string; size?: number; ring?: boolean }) {
  const ringClass = ring ? "ring-4 ring-white/10" : "ring-1 ring-white/15";
  // A photo that fails to load falls back to the initials circle.
  const [failed, setFailed] = useState<string | null>(null);
  if (photo && failed !== photo) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={photo}
        onError={() => setFailed(photo)}
        alt={name}
        style={{ height: size, width: size }}
        className={`shrink-0 rounded-full object-cover ${ringClass}`}
      />
    );
  }
  const initials = name.split(/\s+/).filter(Boolean).map((part) => part[0]).slice(0, 2).join("").toUpperCase();
  return (
    <div
      style={{ height: size, width: size, fontSize: size * 0.36 }}
      className={`flex shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#2a6b40] to-[#92d6a1] font-black text-white ${ringClass}`}
    >
      {initials || "?"}
    </div>
  );
}

function EmptyBoardMessage() {
  const { t } = useT();
  return <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-10 text-center text-2xl font-semibold text-white/40">{t("No production entries for this selection.")}</div>;
}

// Public wall display: no login. It reads /api/board, which serves only what
// the board draws (names, yards, pallet counts) — every endpoint carrying pay,
// rates or hours still requires a session.
export default function LiveBoardPage() {
  return <LiveBoardScreen />;
}
