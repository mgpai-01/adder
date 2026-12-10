"use client";

// Production Summary (Payroll → "Production Summary" button): pallets and pay
// for one week (day by day) or any two dates (week by week), for all yards
// combined, each yard side by side, or one yard only. Downloads as PDF/Excel.
import { BarChart3, ChevronLeft, ChevronRight, Download, Printer, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { calculateEntry, getWeekKey } from "@/lib/payroll";
import type { DailyEntry, Location, PalletType, PayrollSettings, SupplyType } from "@/lib/types";
import { supplySalesTaxRate } from "@/lib/data";
import { supplySpendFor } from "@/lib/supplyPrices";
import { SUPPLY_PRICES_EVENT } from "@/lib/supplyPricesClient";

type Row = { key: string; label: string; entries: number; pallets: number; employees: Set<string>; piecePay: number; makeup: number; totalPay: number; supplies: number };

const money = (value: number) => value.toLocaleString("en-US", { style: "currency", currency: "USD" });
const whole = (value: number) => Math.round(value).toLocaleString("en-US");
const DAY = 86_400_000;

function isoOf(date: Date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}
function addDays(iso: string, days: number) {
  const date = new Date(`${iso}T12:00:00`);
  date.setDate(date.getDate() + days);
  return isoOf(date);
}
function shortDate(iso: string) {
  return new Date(`${iso}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}
function dayLabel(iso: string) {
  return new Date(`${iso}T12:00:00`).toLocaleDateString("en-US", { weekday: "short", month: "numeric", day: "numeric" });
}
function rangeLabel(from: string, to: string) {
  const year = new Date(`${to}T12:00:00`).getFullYear();
  return `${shortDate(from)} – ${shortDate(to)}, ${year}`;
}

export default function ProductionSummary({
  entries,
  locations,
  palletTypes,
  supplyTypes,
  settings,
  darkMode,
  onClose
}: {
  entries: DailyEntry[];
  locations: Location[];
  palletTypes: PalletType[];
  supplyTypes: SupplyType[];
  settings: PayrollSettings;
  darkMode: boolean;
  onClose: () => void;
}) {
  const thisMonday = getWeekKey(isoOf(new Date()));
  const [mode, setMode] = useState<"week" | "custom">("week");
  const [weekStart, setWeekStart] = useState(thisMonday);
  const [from, setFrom] = useState(addDays(thisMonday, -21));
  const [to, setTo] = useState(addDays(thisMonday, 6));
  const [perYard, setPerYard] = useState(false);
  const [only, setOnly] = useState("all");
  // Per yard: the yards switched off (all yards show by default).
  const [hidden, setHidden] = useState<string[]>([]);
  // Redraw when a supply price is edited (or the price list finishes loading).
  const [priceVersion, setPriceVersion] = useState(0);
  useEffect(() => {
    const bump = () => setPriceVersion((value) => value + 1);
    window.addEventListener(SUPPLY_PRICES_EVENT, bump);
    return () => window.removeEventListener(SUPPLY_PRICES_EVENT, bump);
  }, []);

  const yardName = (id: string) => locations.find((location) => location.id === id)?.name ?? (id || "No yard");
  const start = mode === "week" ? weekStart : from <= to ? from : to;
  const end = mode === "week" ? addDays(weekStart, 6) : from <= to ? to : from;
  const range = rangeLabel(start, end);

  const report = useMemo(() => {
    const inRange = entries.filter((entry) => entry.date >= start && entry.date <= end && (only === "all" || entry.locationId === only) && !(perYard && hidden.includes(entry.locationId)));
    const rows = new Map<string, Row>();
    const total: Row = { key: "total", label: "", entries: 0, pallets: 0, employees: new Set(), piecePay: 0, makeup: 0, totalPay: 0, supplies: 0 };
    // Rows: per yard → one per yard; one week → one per day; custom → one per week.
    if (!perYard && mode === "week") {
      for (let index = 0; index < 7; index += 1) {
        const iso = addDays(start, index);
        rows.set(iso, { key: iso, label: dayLabel(iso), entries: 0, pallets: 0, employees: new Set(), piecePay: 0, makeup: 0, totalPay: 0, supplies: 0 });
      }
    }
    for (const entry of inRange) {
      const calc = calculateEntry(entry, palletTypes, settings);
      let key: string;
      let label: string;
      if (perYard) {
        key = entry.locationId || "none";
        label = yardName(entry.locationId);
      } else if (mode === "week") {
        key = entry.date;
        label = dayLabel(entry.date);
      } else {
        key = getWeekKey(entry.date);
        const weekEnd = addDays(key, 6);
        label = `${shortDate(key < start ? start : key)} – ${shortDate(weekEnd > end ? end : weekEnd)}`;
      }
      const row = rows.get(key) ?? { key, label, entries: 0, pallets: 0, employees: new Set<string>(), piecePay: 0, makeup: 0, totalPay: 0, supplies: 0 };
      for (const target of [row, total]) {
        target.entries += 1;
        target.pallets += calc.quantity;
        target.employees.add(entry.employeeId);
        target.piecePay += calc.pieceEarnings;
        target.makeup += calc.additionalOwed;
        target.totalPay += calc.totalPay;
        target.supplies += supplySpendFor([entry], supplyTypes, supplySalesTaxRate);
      }
      rows.set(key, row);
    }
    let list = Array.from(rows.values());
    // A one-week view drops Sunday when nothing was entered that day.
    if (!perYard && mode === "week") list = list.filter((row, index) => index < 6 || row.entries > 0);
    list.sort((a, b) => (perYard ? b.pallets - a.pallets : a.key.localeCompare(b.key)));
    return { rows: list, total };
  }, [entries, palletTypes, supplyTypes, settings, start, end, only, perYard, hidden, mode, locations, priceVersion]); // eslint-disable-line react-hooks/exhaustive-deps

  const { rows, total } = report;
  const unit = perYard ? "yard" : mode === "week" ? "day" : "week";
  const activeRows = rows.filter((row) => row.entries > 0);
  const average = (value: number) => (activeRows.length ? value / activeRows.length : 0);
  const maxPallets = Math.max(1, ...rows.map((row) => row.pallets));
  const firstColumn = perYard ? "Yard" : mode === "week" ? "Day" : "Week";
  const changeColumn = perYard ? "Share of total" : mode === "week" ? "vs. day before" : "vs. week before";
  const shownYards = locations.filter((location) => !hidden.includes(location.id));
  const someHidden = perYard && hidden.length > 0;
  const yardTitle = only === "all" ? (perYard ? (someHidden ? `Per yard: ${shownYards.map((location) => location.name).join(", ")}` : "Per yard") : "All yards combined") : yardName(only);
  const toggleYard = (id: string) =>
    setHidden((current) => {
      if (current.includes(id)) return current.filter((value) => value !== id);
      // Keep at least one yard showing.
      return shownYards.length > 1 ? [...current, id] : current;
    });
  const fileStem = `mgp-production-summary-${start}-to-${end}`;

  function changeText(index: number) {
    const row = rows[index];
    if (perYard) return total.pallets ? `${Math.round((row.pallets / total.pallets) * 100)}%` : "—";
    const before = rows[index - 1];
    if (!before || before.pallets === 0 || row.entries === 0) return "—";
    const diff = row.pallets - before.pallets;
    return `${diff >= 0 ? "▲ +" : "▼ "}${whole(diff)} (${diff >= 0 ? "+" : ""}${((diff / before.pallets) * 100).toFixed(1)}%)`;
  }

  // Repair expense per pallet = (repair pay + supplies) ÷ pallets. Three
  // decimals: a tenth of a cent per pallet is real money over a year.
  const perPallet = (amount: number, pallets: number) => (pallets ? `$${(amount / pallets).toFixed(3)}` : "—");
  const cellsFor = (row: Row) => [whole(row.pallets), row.employees.size, money(row.piecePay), money(row.makeup), money(row.totalPay), money(row.supplies), perPallet(row.totalPay, row.pallets), perPallet(row.totalPay + row.supplies, row.pallets)];
  const tableRows = () => rows.map((row, index) => { const [pallets, ...rest] = cellsFor(row); return [row.label, row.entries, pallets, changeText(index), ...rest]; });
  const header = [firstColumn, "Entries", "Pallets", changeColumn, "Employees", "Piece pay", "Make-up", "Total payroll", "Supplies", "Pay / pallet", "Repair cost / pallet"];
  const footer = (() => { const [pallets, ...rest] = cellsFor(total); return [perYard && !someHidden ? "All yards" : "Total", total.entries, pallets, "", ...rest]; })();

  async function downloadPdf() {
    const { jsPDF } = await import("jspdf");
    const autoTable = (await import("jspdf-autotable")).default;
    const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "letter" });
    doc.setFont("helvetica", "bold");
    doc.setFontSize(16);
    doc.text("MGP Pallet Repair — Production Summary", 40, 44);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(10);
    doc.text(`${range}  ·  ${yardTitle}  ·  Generated ${new Date().toLocaleString("en-US")}`, 40, 62);
    const boxes = [
      ["Total pallets", whole(total.pallets)],
      [`Avg pallets / ${unit}`, whole(average(total.pallets))],
      ["Total payroll", money(total.totalPay)],
      [`Avg payroll / ${unit}`, money(average(total.totalPay))],
      ["Repair cost / pallet", perPallet(total.totalPay + total.supplies, total.pallets)]
    ];
    boxes.forEach(([label, value], index) => {
      const x = 40 + index * 144;
      doc.setDrawColor(210);
      doc.roundedRect(x, 76, 136, 44, 4, 4);
      doc.setFontSize(8);
      doc.setTextColor(100);
      doc.text(label.toUpperCase(), x + 8, 90);
      doc.setFontSize(14);
      doc.setTextColor(20);
      doc.setFont("helvetica", "bold");
      doc.text(value, x + 8, 110);
      doc.setFont("helvetica", "normal");
    });
    autoTable(doc, {
      startY: 136,
      head: [header],
      body: tableRows().map((row) => row.map(String)),
      foot: [footer.map(String)],
      headStyles: { fillColor: [23, 34, 43] },
      footStyles: { fillColor: [232, 241, 234], textColor: 20, fontStyle: "bold" },
      styles: { fontSize: 8 }
    });
    doc.save(`${fileStem}.pdf`);
  }

  async function downloadExcel() {
    const ExcelJSModule = await import("exceljs");
    const ExcelJS = ((ExcelJSModule as unknown as { default?: typeof ExcelJSModule }).default ?? ExcelJSModule) as typeof ExcelJSModule;
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("Production Summary");
    sheet.addRow(["MGP Pallet Repair — Production Summary"]).font = { bold: true, size: 14 };
    sheet.addRow(["Date range", `${start} to ${end}`]);
    sheet.addRow(["Yards", yardTitle]);
    sheet.addRow(["Generated", new Date().toLocaleString("en-US")]);
    sheet.addRow([]);
    sheet.addRow(header).font = { bold: true };
    for (const [index, row] of rows.entries()) {
      sheet.addRow([row.label, row.entries, Math.round(row.pallets), changeText(index), row.employees.size, round2(row.piecePay), round2(row.makeup), round2(row.totalPay), round2(row.supplies), row.pallets ? row.totalPay / row.pallets : "", row.pallets ? (row.totalPay + row.supplies) / row.pallets : ""]);
    }
    sheet.addRow([perYard && !someHidden ? "All yards" : "Total", total.entries, Math.round(total.pallets), "", total.employees.size, round2(total.piecePay), round2(total.makeup), round2(total.totalPay), round2(total.supplies), total.pallets ? total.totalPay / total.pallets : "", total.pallets ? (total.totalPay + total.supplies) / total.pallets : ""]).font = { bold: true };
    for (const column of [6, 7, 8, 9]) sheet.getColumn(column).numFmt = '"$"#,##0.00';
    for (const column of [10, 11]) sheet.getColumn(column).numFmt = '"$"#,##0.000';
    sheet.getColumn(3).numFmt = "#,##0";
    sheet.columns.forEach((column, index) => (column.width = index === 0 ? 22 : 15));
    const buffer = await workbook.xlsx.writeBuffer();
    const url = URL.createObjectURL(new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${fileStem}.xlsx`;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  function print() {
    const escape = (value: unknown) => String(value).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c] ?? c);
    const cells = (row: unknown[], tag: string) => `<tr>${row.map((cell) => `<${tag}>${escape(cell)}</${tag}>`).join("")}</tr>`;
    const win = window.open("", "_blank");
    if (!win) return;
    win.document.write(`<!doctype html><title>Production Summary</title><style>body{font-family:Arial,sans-serif;margin:24px;color:#17222b}h1{font-size:20px;margin:0}p{margin:4px 0 16px;color:#555}table{width:100%;border-collapse:collapse;font-size:12px}th,td{padding:6px 8px;border-bottom:1px solid #ddd;text-align:left}th{background:#17222b;color:#fff}tfoot td{font-weight:bold;background:#e8f1ea}</style>
<h1>MGP Pallet Repair — Production Summary</h1><p>${escape(range)} · ${escape(yardTitle)}</p>
<table><thead>${cells(header, "th")}</thead><tbody>${tableRows().map((row) => cells(row, "td")).join("")}</tbody><tfoot>${cells(footer, "td")}</tfoot></table>`);
    win.document.close();
    win.focus();
    win.print();
  }

  const panel = darkMode ? "bg-steel-900 text-white border-white/10" : "bg-white text-steel-900 border-steel-100";
  const box = darkMode ? "border-white/10" : "border-steel-200";
  const muted = darkMode ? "text-steel-300" : "text-steel-500";
  const chip = (on: boolean) =>
    `touch-target rounded-full border px-4 py-1.5 text-sm font-black ${on ? "border-[#2a6b40] bg-[#2a6b40] text-white" : darkMode ? "border-white/20" : "border-steel-300 bg-white"}`;
  const input = `rounded border px-3 py-2 font-bold ${darkMode ? "border-white/20 bg-steel-800 text-white" : "border-steel-300 bg-white"}`;

  return (
    <div className="fixed inset-0 z-[70] flex items-start justify-center overflow-y-auto bg-steel-900/70 p-3 sm:p-6" onClick={onClose}>
      <div className={`w-full max-w-6xl rounded-lg border p-4 shadow-2xl sm:p-6 ${panel}`} onClick={(event) => event.stopPropagation()}>
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="mr-auto flex items-center gap-2 text-2xl font-black">
            <BarChart3 size={24} /> Production Summary
          </h2>
          <button type="button" className={`touch-target flex items-center gap-2 rounded border px-3 py-2 font-black ${box}`} onClick={() => void downloadPdf()}>
            <Download size={17} /> PDF
          </button>
          <button type="button" className={`touch-target flex items-center gap-2 rounded border px-3 py-2 font-black ${box}`} onClick={() => void downloadExcel()}>
            <Download size={17} /> Excel
          </button>
          <button type="button" className={`touch-target flex items-center gap-2 rounded border px-3 py-2 font-black ${box}`} onClick={print}>
            <Printer size={17} /> Print
          </button>
          <button type="button" aria-label="Close" className={`touch-target rounded border p-2 ${box}`} onClick={onClose}>
            <X size={20} />
          </button>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <button type="button" className={chip(mode === "week")} onClick={() => setMode("week")}>This week</button>
          <button type="button" className={chip(mode === "custom")} onClick={() => setMode("custom")}>Custom</button>
          {mode === "week" ? (
            <div className="ml-1 flex items-center gap-1 font-black">
              <button type="button" aria-label="Previous week" className="touch-target rounded p-1" onClick={() => setWeekStart(addDays(weekStart, -7))}>
                <ChevronLeft size={22} />
              </button>
              <span>{range}</span>
              <button type="button" aria-label="Next week" className="touch-target rounded p-1" onClick={() => setWeekStart(addDays(weekStart, 7))}>
                <ChevronRight size={22} />
              </button>
              {weekStart !== thisMonday && (
                <button type="button" className={`ml-1 text-sm font-black underline ${muted}`} onClick={() => setWeekStart(thisMonday)}>
                  Back to this week
                </button>
              )}
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2 font-bold">
              <label className="flex items-center gap-2">
                From <input type="date" className={input} value={from} onChange={(event) => event.target.value && setFrom(event.target.value)} />
              </label>
              <label className="flex items-center gap-2">
                To <input type="date" className={input} value={to} onChange={(event) => event.target.value && setTo(event.target.value)} />
              </label>
            </div>
          )}
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <span className={`text-xs font-black uppercase ${muted}`}>Yards:</span>
          <button type="button" className={chip(!perYard && only === "all")} onClick={() => { setPerYard(false); setOnly("all"); }}>All yards combined</button>
          <button type="button" className={chip(perYard && only === "all")} onClick={() => { setPerYard(true); setOnly("all"); }}>Per yard</button>
          {perYard ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className={`text-sm font-bold ${muted}`}>Show:</span>
              {locations.map((location) => {
                const on = !hidden.includes(location.id);
                return (
                  <button key={location.id} type="button" aria-pressed={on} className={chip(on)} onClick={() => toggleYard(location.id)}>
                    {on ? "✓ " : ""}{location.name}
                  </button>
                );
              })}
            </div>
          ) : (
          <label className={`flex items-center gap-2 text-sm font-bold ${muted}`}>
            Only:
            <select className={input} value={only} onChange={(event) => { setOnly(event.target.value); if (event.target.value !== "all") setPerYard(false); }}>
              <option value="all">All</option>
              {locations.map((location) => (
                <option key={location.id} value={location.id}>{location.name}</option>
              ))}
            </select>
          </label>
          )}
        </div>

        <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-5">
          {[
            ["Total pallets", whole(total.pallets)],
            [perYard ? "Top yard" : `Avg pallets / ${unit}`, perYard ? (activeRows[0]?.label ?? "—") : whole(average(total.pallets))],
            ["Total payroll", money(total.totalPay)],
            [`Avg payroll / ${unit}`, money(average(total.totalPay))],
            ["Repair cost / pallet", perPallet(total.totalPay + total.supplies, total.pallets)]
          ].map(([label, value]) => (
            <div key={label} className={`rounded border p-3 ${box}`}>
              <p className={`text-xs font-black uppercase ${muted}`}>{label}</p>
              <p className="text-2xl font-black">{value}</p>
            </div>
          ))}
        </div>

        <p className={`mt-5 text-xs font-black uppercase ${muted}`}>
          Pallets per {unit} · {range}
          {only !== "all" && ` · ${yardName(only)} only`}
          {someHidden && ` · ${shownYards.map((location) => location.name).join(", ")}`}
        </p>
        {total.entries === 0 ? (
          <p className={`my-8 text-center font-bold ${muted}`}>No entries in these dates{only !== "all" ? ` for ${yardName(only)}` : someHidden ? ` for ${shownYards.map((location) => location.name).join(", ")}` : ""}.</p>
        ) : (
          <div className={`mt-2 flex h-48 items-end gap-3 border-b px-2 ${box}`}>
            {rows.map((row) => (
              <div key={row.key} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end">
                <span className="text-xs font-black sm:text-sm">{row.pallets ? whole(row.pallets) : ""}</span>
                <div className="w-3/4 rounded-t bg-[#2a6b40]" style={{ height: `${(row.pallets / maxPallets) * 140}px` }} />
                <span className={`mt-1 truncate text-[11px] font-black sm:text-xs ${muted}`}>{row.label}</span>
              </div>
            ))}
          </div>
        )}

        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[980px] text-sm">
            <thead>
              <tr className={`text-left text-xs uppercase ${muted}`}>
                {header.map((cell) => (
                  <th key={cell} className={`border-b-2 px-2 py-2 ${box}`}>{cell}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, index) => {
                const change = changeText(index);
                return (
                  <tr key={row.key} className={`border-b ${box}`}>
                    <td className="px-2 py-2 font-black">{row.label}</td>
                    <td className="px-2 py-2">{row.entries}</td>
                    <td className="px-2 py-2 font-black">{whole(row.pallets)}</td>
                    <td className={`px-2 py-2 font-black ${change.startsWith("▲") ? "text-[#1f7a4d]" : change.startsWith("▼") ? "text-[#c0392b]" : ""}`}>{change}</td>
                    <td className="px-2 py-2">{row.employees.size}</td>
                    <td className="px-2 py-2">{money(row.piecePay)}</td>
                    <td className="px-2 py-2">{money(row.makeup)}</td>
                    <td className="px-2 py-2 font-black">{money(row.totalPay)}</td>
                    <td className="px-2 py-2">{money(row.supplies)}</td>
                    <td className="px-2 py-2">{perPallet(row.totalPay, row.pallets)}</td>
                    <td className="px-2 py-2 font-black text-[#2a6b40]">{perPallet(row.totalPay + row.supplies, row.pallets)}</td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className={`border-t-2 border-[#2a6b40] font-black ${darkMode ? "bg-white/5" : "bg-[#f4f7f2]"}`}>
                {footer.map((cell, index) => (
                  <td key={index} className="px-2 py-2">{cell}</td>
                ))}
              </tr>
            </tfoot>
          </table>
        </div>
        <p className={`mt-3 text-xs font-bold ${muted}`}>
          Same pay math as Payroll and the exports. Supplies use each day&apos;s price (with sales tax where it applies), so a price change never alters older weeks. Repair cost / pallet = (total payroll + supplies) ÷ pallets.
        </p>
      </div>
    </div>
  );
}

function round2(value: number) {
  return Math.round(value * 100) / 100;
}
