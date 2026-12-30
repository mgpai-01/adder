"use client";

import { MapPin } from "lucide-react";
import { useState } from "react";
import { createPortal } from "react-dom";
import type { FleetItem } from "@/lib/samsara";
import type { YardArea } from "@/lib/yards";
import { TRAILER_GROUPS, groupColor, trailerGroup, unitColor, type UnitColor } from "@/lib/unitColors";

// The Yard board under the fleet map: one card per yard (plus "Not at a
// yard"), each showing the trucks and trailers parked there right now as
// compact tags — trucks first, then trailers grouped by length. It's rebuilt from the live
// positions on every refresh, so a trailer that moves from one yard to
// another moves to that yard's card.

const YARD_COLOR = "#7c3aed";
const OTHER_COLOR = "#6c7a86";

function ago(iso: string): string {
  const then = Date.parse(iso);
  if (!Number.isFinite(then)) return "";
  const minutes = Math.max(0, Math.round((Date.now() - then) / 60_000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours} hr ago` : `${Math.round(hours / 24)} days ago`;
}

// The card that pops up over a unit tag on hover (or keyboard focus): the
// street it's on, the yard / Samsara place it's in, and when it last
// reported. Drawn in a portal at a fixed spot so the yard card's rounded
// edge never clips it; flips below the tag when there's no room above.
type HoverSpot = { left: number; top: number; below: boolean };

function UnitHoverCard({ item, label, place, status, color, spot, darkMode }: {
  item: FleetItem; label: string; place: string; status: string; color: UnitColor; spot: HoverSpot; darkMode: boolean;
}) {
  const kind = item.kind === "truck" ? "Truck" : item.kind === "trailer" ? (item.size ? `${item.size} trailer` : "Trailer") : "Equipment";
  const street = item.address?.trim() || "No street address from Samsara";
  return createPortal(
    <div
      role="tooltip"
      className={`pointer-events-none fixed z-[1200] w-72 rounded-lg border p-3 text-left shadow-2xl ${darkMode ? "border-white/15 bg-[#17222b] text-white" : "border-steel-100 bg-white text-steel-900"}`}
      style={{ left: spot.left, top: spot.top, transform: spot.below ? "translateX(-50%)" : "translate(-50%, -100%)" }}
    >
      <div className="flex items-center gap-2">
        <span className="rounded px-1.5 py-0.5 text-[11px] font-black leading-4" style={{ background: color.bg, color: color.fg, boxShadow: color.border ? `inset 0 0 0 1px ${color.border}` : undefined }}>
          {label}
        </span>
        <span className={`text-xs font-bold ${darkMode ? "text-steel-100" : "text-steel-500"}`}>{kind}</span>
      </div>
      {item.name !== label && <p className="mt-1 truncate text-xs font-bold opacity-70">{item.name}</p>}
      <p className="mt-2 flex items-start gap-1.5 text-sm font-black leading-snug">
        <MapPin size={15} className="mt-0.5 shrink-0 text-[#7c3aed]" />
        <span>{street}</span>
      </p>
      <p className={`mt-1 pl-[21px] text-xs font-bold ${darkMode ? "text-steel-100" : "text-steel-500"}`}>{place}</p>
      <p className={`mt-2 border-t pt-2 text-xs font-bold ${darkMode ? "border-white/10 text-steel-100" : "border-steel-100 text-steel-500"}`}>
        {status} · click for map
      </p>
    </div>,
    document.body
  );
}

export default function YardBoard({
  waiting = false,
  items,
  yards,
  yardOf,
  unitLabel,
  darkMode,
  onFocus,
  onZoomYard
}: {
  waiting?: boolean;
  items: FleetItem[];
  yards: YardArea[];
  yardOf: Map<string, YardArea>;
  unitLabel: (item: FleetItem) => string;
  darkMode: boolean;
  onFocus: (item: FleetItem) => void;
  onZoomYard: (yard: YardArea) => void;
}) {
  if (yards.length === 0) return null;

  const byLabel = (a: FleetItem, b: FleetItem) => unitLabel(a).localeCompare(unitLabel(b), undefined, { numeric: true });
  const cards = [
    ...yards.map((yard) => ({ key: yard.id, yard, units: items.filter((item) => yardOf.get(item.id)?.id === yard.id) })),
    { key: "away", yard: null as YardArea | null, units: items.filter((item) => !yardOf.has(item.id)) }
  ];

  const card = darkMode ? "border-white/10 bg-white/[0.04]" : "border-steel-100 bg-white shadow-panel";
  const muted = darkMode ? "text-steel-100" : "text-steel-500";

  // Units as small tags that wrap side by side, so a yard with 20 trailers
  // takes a few lines, not 20 rows — the whole board fits on one screen.
  // Hover / long-press for the full name and last report; tap to find it.
  function UnitTag({ item, color }: { item: FleetItem; color: UnitColor }) {
    const [spot, setSpot] = useState<HoverSpot | null>(null);
    const moving = item.speedMph !== null && item.speedMph > 2;
    const status = moving ? `Moving ${Math.round(item.speedMph ?? 0)} mph · updated ${ago(item.time)}` : `Parked · last report ${ago(item.time)}`;
    const yard = yardOf.get(item.id);
    const place = yard ? `In ${yard.name}` : item.samsaraPlace?.name ? `At ${item.samsaraPlace.name}` : "Not at a yard";
    const show = (target: HTMLElement) => {
      const box = target.getBoundingClientRect();
      const below = box.top < 190;
      setSpot({ left: Math.min(Math.max(box.left + box.width / 2, 152), window.innerWidth - 152), top: below ? box.bottom + 8 : box.top - 8, below });
    };
    return (
      <button
        type="button"
        onClick={() => onFocus(item)}
        onMouseEnter={(event) => show(event.currentTarget)}
        onMouseLeave={() => setSpot(null)}
        onFocus={(event) => show(event.currentTarget)}
        onBlur={() => setSpot(null)}
        aria-label={`${unitLabel(item)}: ${item.address || "no address"}. ${status}`}
        className="relative min-h-0 rounded px-1.5 py-0.5 text-[11px] font-black leading-4 transition hover:brightness-110"
        style={{ background: color.bg, color: color.fg, boxShadow: color.border ? `inset 0 0 0 1px ${color.border}` : undefined }}
      >
        {unitLabel(item)}
        {moving && <span className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full border border-white bg-safety-500" />}
        {spot && <UnitHoverCard item={item} label={unitLabel(item)} place={place} status={status} color={color} spot={spot} darkMode={darkMode} />}
      </button>
    );
  }

  function Group({ title, color, units, perUnit = false }: { title: string; color: UnitColor; units: FleetItem[]; perUnit?: boolean }) {
    if (units.length === 0) return null;
    return (
      // Label above the tags (not beside them), so the tags get the card's
      // full width — 2–3 per line even with six yard cards across.
      <div>
        <p className="mb-1 text-[10px] font-black uppercase leading-4 tracking-wide" style={{ color: darkMode && (color.label === "#111111" || color.label === "#17222b") ? "#e5e7eb" : color.label }}>
          {title} <span className={muted}>· {units.length}</span>
        </p>
        <div className="flex min-w-0 flex-wrap gap-1">
          {units.map((item) => (
            <UnitTag key={item.id} item={item} color={perUnit ? unitColor(item.kind, item.size) : color} />
          ))}
        </div>
      </div>
    );
  }

  return (
    // One column per card on wide screens (yards + "Not at a yard"), so
    // adding a yard in lib/yards just adds a card.
    <div
      className="grid gap-3 md:grid-cols-2 lg:grid-cols-3 xl:[grid-template-columns:repeat(var(--yard-cards),minmax(0,1fr))]"
      style={{ ["--yard-cards" as string]: cards.length }}
    >
      {cards.map(({ key, yard, units }) => {
        const trucks = units.filter((item) => item.kind === "truck").sort(byLabel);
        const trailers = units.filter((item) => item.kind === "trailer");
        const others = units.filter((item) => item.kind !== "truck" && item.kind !== "trailer").sort(byLabel);
        // Trailers in the fixed groups: Boxes, 53 ft, 48 ft, 45 ft, 54 ft flatbeds, Flatbeds.
        const groups = TRAILER_GROUPS.filter((group) => trailers.some((item) => trailerGroup(item.size) === group));
        const accent = yard ? YARD_COLOR : OTHER_COLOR;
        return (
          <section key={key} className={`flex flex-col overflow-hidden rounded border ${card}`}>
            <header className="border-t-4 px-3 pb-2 pt-2" style={{ borderTopColor: accent }}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  {yard ? (
                    <button
                      type="button"
                      onClick={() => onZoomYard(yard)}
                      className="block min-h-0 w-full truncate text-left text-base font-black hover:underline"
                      title={`Show ${yard.name} on the map`}
                    >
                      {yard.name}
                    </button>
                  ) : (
                    <p className="text-base font-black">Not at a yard</p>
                  )}
                  <p className={`truncate text-[11px] font-bold ${muted}`}>
                    {yard ? (yard.placeName ? `Geofence: ${yard.placeName}` : "250 m around the address") : "On the road or elsewhere"}
                  </p>
                </div>
                <span className="shrink-0 text-2xl font-black leading-none" style={{ color: accent }}>
                  {units.length}
                </span>
              </div>
              <p className={`mt-1 text-xs font-black ${muted}`}>
                {trucks.length} truck{trucks.length === 1 ? "" : "s"} · {trailers.length} trailer{trailers.length === 1 ? "" : "s"}
                {others.length ? ` · ${others.length} other` : ""}
              </p>
            </header>
            <div className={`grid flex-1 grid-cols-[minmax(0,1fr)] content-start gap-1.5 border-t px-3 py-2 ${darkMode ? "border-white/10" : "border-steel-100"}`}>
              {units.length === 0 ? (
                <p className={`py-1 text-center text-xs font-bold ${muted}`}>{waiting ? "Loading from Samsara…" : "Nothing here right now"}</p>
              ) : (
                <>
                  <Group title="Trucks" color={unitColor("truck")} units={trucks} />
                  {groups.map((group) => {
                    const units = trailers.filter((item) => trailerGroup(item.size) === group).sort(byLabel);
                    return <Group key={group} title={group} color={groupColor(group)} units={units} perUnit />;
                  })}
                  <Group title="Other" color={unitColor("other")} units={others} />
                </>
              )}
            </div>
          </section>
        );
      })}
    </div>
  );
}
