"use client";

// "Loads by yard" panel on the Production Grid: each yard's good pallets for
// the week turned into truck loads (1 load = 600 pallets), as a ranked bar
// with a white line at every full load, plus the last 6 weeks as small bars.
// Rejects (QC deductions) are left out, so loads count only good pallets.

import { useEffect, useRef, useState } from "react";

export const PALLETS_PER_LOAD = 600;

// Opening the Production Grid plays a short intro: the bars grow from the
// left one yard after another, the numbers count up, and the 6-week bars rise.
// Changing the week animates from the old numbers to the new ones. People who
// ask their device for reduced motion get the final numbers straight away.
const EASE = "cubic-bezier(0.22, 1, 0.36, 1)";
const GROW_MS = 1100;
const STAGGER_MS = 140;

function prefersReducedMotion() {
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
}

function useCountUp(target: number, delay: number) {
  const [value, setValue] = useState(0);
  const from = useRef(0);
  useEffect(() => {
    if (prefersReducedMotion()) {
      from.current = target;
      setValue(target);
      return;
    }
    const start = from.current;
    let raf = 0;
    let began = 0;
    const tick = (now: number) => {
      if (!began) began = now;
      const t = Math.min(1, Math.max(0, (now - began - delay) / GROW_MS));
      const eased = 1 - Math.pow(1 - t, 3);
      const next = start + (target - start) * eased;
      from.current = next;
      setValue(next);
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, delay]);
  return value;
}

function CountUp({ value, delay, format }: { value: number; delay: number; format: (value: number) => string }) {
  return <>{format(useCountUp(value, delay))}</>;
}

export type YardLoads = {
  id: string;
  name: string;
  // Good pallets per week, oldest first; the last one is the week shown.
  weeks: number[];
};

const YARD_COLORS: Record<string, string> = { fontana: "#2a6b40", mesa: "#1a73cc", citrus: "#c2620a" };
const SPARE = ["#7c3aed", "#0f766e", "#b45309", "#be185d"];

const loads = (pallets: number) => pallets / PALLETS_PER_LOAD;
const fmtLoads = (pallets: number) => loads(pallets).toFixed(1);
const whole = (value: number) => Math.round(value).toLocaleString("en-US");

export default function LoadsByYard({ yards, weekLabel }: { yards: YardLoads[]; weekLabel: string }) {
  // Starts at zero and flips after the first paint, so the bars animate in.
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const id = requestAnimationFrame(() => requestAnimationFrame(() => setShown(true)));
    return () => cancelAnimationFrame(id);
  }, []);
  let spare = 0;
  const rows = yards
    .map((yard) => ({ ...yard, color: YARD_COLORS[yard.id] ?? SPARE[spare++ % SPARE.length], now: yard.weeks[yard.weeks.length - 1] ?? 0 }))
    .sort((a, b) => b.now - a.now);
  const maxNow = Math.max(0, ...rows.map((row) => loads(row.now)));
  // Room for one more load than the leader, so the bar never touches the end.
  const scale = Math.max(2, Math.ceil(maxNow + 0.5));
  const maxWeek = Math.max(1, ...rows.flatMap((row) => row.weeks));
  const total = rows.reduce((sum, row) => sum + row.now, 0);

  return (
    <div className="overflow-hidden rounded border border-steel-100 bg-white p-4 text-steel-900">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
        <div>
          <p className="text-sm font-black uppercase tracking-wide">Loads by yard</p>
          <p className="text-xs font-bold text-steel-500">
            1 load = {whole(PALLETS_PER_LOAD)} pallets · each white line = 1 full load · rejects not counted
          </p>
        </div>
        <span className="text-xs font-bold text-steel-500">{weekLabel}</span>
      </div>
      <div className="grid gap-3">
        {rows.map((row, index) => {
          const delay = index * STAGGER_MS;
          return (
          <div key={row.id} className="grid grid-cols-[minmax(0,1fr)] items-center gap-2 sm:grid-cols-[150px_minmax(0,1fr)_170px] sm:gap-4">
            <p className="truncate text-[15px] font-black">
              {index + 1} · {row.name}
            </p>
            <div className="relative h-9" title={`${fmtLoads(row.now)} loads · ${whole(row.now)} pallets`}>
              <div className="absolute inset-0 overflow-hidden rounded-[9px] bg-steel-50">
                {row.now > 0 && (
                  <div
                    className="absolute inset-y-0 left-0 rounded-[9px] motion-reduce:!transition-none"
                    style={{
                      width: shown ? `${Math.min(100, (loads(row.now) / scale) * 100)}%` : "0%",
                      background: row.color,
                      transition: `width ${GROW_MS}ms ${EASE} ${delay}ms`
                    }}
                  />
                )}
              </div>
              {/* One white line per full load. Each jumps up as the bar
                  reaches it (the bar eases out, so the timing follows that
                  curve); lines past the end of the bar pop in afterwards. */}
              {Array.from({ length: scale - 1 }, (_value, k) => {
                const at = (k + 1) / scale;
                const reach = loads(row.now) / scale;
                const passed = reach > 0 ? at / reach : 2;
                const wait =
                  passed <= 1
                    ? delay + (1 - Math.pow(1 - passed, 1 / 5)) * GROW_MS
                    : delay + GROW_MS * 0.55 + (k + 1 - Math.floor(loads(row.now))) * 70;
                return (
                  <i
                    key={k}
                    className={`pointer-events-none absolute inset-y-0 block w-[2px] ${shown ? "load-tick" : "opacity-0"}`}
                    style={{ left: `calc(${at * 100}% - 1px)`, background: "rgba(255,255,255,0.85)", animationDelay: `${Math.round(wait)}ms` }}
                  />
                );
              })}
              {/* Own background so the load lines never cut through the text. */}
              <span className="absolute inset-y-0 left-2 flex items-center">
                <span
                  className="rounded-md px-1.5 py-0.5 text-sm font-black"
                  style={
                    row.now > 0 && loads(row.now) / scale > 0.18
                      ? { color: "#fff", background: row.color }
                      : { color: "#45525b", background: "#f6f8f9" }
                  }
                >
                  <CountUp value={loads(row.now)} delay={delay} format={(v) => v.toFixed(1)} /> loads
                </span>
              </span>
            </div>
            <div className="flex items-center justify-between gap-3 sm:justify-end">
              <div className="flex h-9 w-[70px] items-end gap-1" title="Last 6 weeks (darkest = this week)" aria-hidden>
                {row.weeks.map((pallets, i) => (
                  <i
                    key={i}
                    className="block flex-1 rounded-t-[3px] motion-reduce:!transition-none"
                    style={{
                      height: shown ? `${Math.max(6, (pallets / maxWeek) * 100)}%` : "0%",
                      background: row.color,
                      opacity: i === row.weeks.length - 1 ? 1 : 0.32,
                      transition: `height 700ms ${EASE} ${delay + 250 + i * 60}ms`
                    }}
                  />
                ))}
              </div>
              <p className="text-right text-xs font-bold leading-tight text-steel-500">
                <b className="block text-xl font-black tabular-nums text-steel-900">
                  <CountUp value={row.now} delay={delay} format={whole} />
                </b>
                pallets
              </p>
            </div>
          </div>
          );
        })}
      </div>
      <div className="mt-3 flex flex-wrap justify-between gap-2 text-xs font-bold text-steel-500">
        <span>Small bars = last 6 weeks (darkest = this week)</span>
        <span>
          All yards:{" "}
          <b className="text-steel-900">
            <CountUp value={loads(total)} delay={0} format={(v) => v.toFixed(1)} /> loads
          </b>{" "}
          · <CountUp value={total} delay={0} format={whole} /> pallets
        </span>
      </div>
    </div>
  );
}
