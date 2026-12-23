// "Loads by yard" panel on the Production Grid: each yard's good pallets for
// the week turned into truck loads (1 load = 600 pallets), as a ranked bar
// with a white line at every full load, plus the last 6 weeks as small bars.
// Rejects (QC deductions) are left out, so loads count only good pallets.

export const PALLETS_PER_LOAD = 600;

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
  let spare = 0;
  const rows = yards
    .map((yard) => ({ ...yard, color: YARD_COLORS[yard.id] ?? SPARE[spare++ % SPARE.length], now: yard.weeks[yard.weeks.length - 1] ?? 0 }))
    .sort((a, b) => b.now - a.now);
  const maxNow = Math.max(0, ...rows.map((row) => loads(row.now)));
  // Room for one more load than the leader, so the bar never touches the end.
  const scale = Math.max(2, Math.ceil(maxNow + 0.5));
  const step = 100 / scale;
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
        {rows.map((row, index) => (
          <div key={row.id} className="grid grid-cols-[minmax(0,1fr)] items-center gap-2 sm:grid-cols-[150px_minmax(0,1fr)_170px] sm:gap-4">
            <p className="truncate text-[15px] font-black">
              {index + 1} · {row.name}
            </p>
            <div className="relative h-9 overflow-hidden rounded-[9px] bg-steel-50" title={`${fmtLoads(row.now)} loads · ${whole(row.now)} pallets`}>
              {row.now > 0 && (
                <div
                  className="absolute inset-y-0 left-0 rounded-[9px]"
                  style={{ width: `${Math.min(100, (loads(row.now) / scale) * 100)}%`, background: row.color }}
                />
              )}
              <div
                className="pointer-events-none absolute inset-0"
                style={{
                  background: `repeating-linear-gradient(90deg, transparent 0, transparent calc(${step}% - 2px), rgba(255,255,255,0.8) calc(${step}% - 2px), rgba(255,255,255,0.8) ${step}%)`
                }}
              />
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
                  {fmtLoads(row.now)} loads
                </span>
              </span>
            </div>
            <div className="flex items-center justify-between gap-3 sm:justify-end">
              <div className="flex h-9 w-[70px] items-end gap-1" title="Last 6 weeks (darkest = this week)" aria-hidden>
                {row.weeks.map((pallets, i) => (
                  <i
                    key={i}
                    className="block flex-1 rounded-t-[3px]"
                    style={{
                      height: `${Math.max(6, (pallets / maxWeek) * 100)}%`,
                      background: row.color,
                      opacity: i === row.weeks.length - 1 ? 1 : 0.32
                    }}
                  />
                ))}
              </div>
              <p className="text-right text-xs font-bold leading-tight text-steel-500">
                <b className="block text-xl font-black tabular-nums text-steel-900">{whole(row.now)}</b>pallets
              </p>
            </div>
          </div>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap justify-between gap-2 text-xs font-bold text-steel-500">
        <span>Small bars = last 6 weeks (darkest = this week)</span>
        <span>
          All yards: <b className="text-steel-900">{fmtLoads(total)} loads</b> · {whole(total)} pallets
        </span>
      </div>
    </div>
  );
}
