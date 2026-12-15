// "This week by grade" panel on each person's Production Grid card: their
// week's pallets grouped by the grade line under each pallet name ("GRADE A
// #1", "REGULAR", "BLOCK"…), with a colored mix bar, each grade's count,
// dollars and share, rejects in red, and an All types total. Pallet types
// that share a grade line add together; a custom type added later gets its
// own tile automatically; grades with nothing this week are hidden.
import { gradeGroups, type GradeRow } from "@/lib/gradeTotals";

export type { GradeRow };

const whole = (value: number) => Math.round(value).toLocaleString("en-US");
const money = (value: number) =>
  `${value < 0 ? "−" : ""}$${Math.abs(value).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export default function GradeTotals({
  rows,
  totalQty,
  totalAmount,
  weekLabel
}: {
  rows: GradeRow[];
  totalQty: number;
  totalAmount: number;
  weekLabel: string;
}) {
  const { groups: list, good } = gradeGroups(rows);
  const colorOf = new Map(list.map((group) => [group.key, group.color]));
  const share = (qty: number) => (good > 0 ? `${Math.round((qty / good) * 100)}%` : "—");

  return (
    <div className="grid w-full gap-3 rounded-[10px] border border-steel-100 bg-gradient-to-b from-[#fbfcfb] to-[#f4f7f5] p-3 sm:grid-cols-[1fr_150px] lg:ml-auto lg:w-auto lg:min-w-[560px] lg:flex-1">
      <div className="min-w-0">
        <div className="mb-2 flex items-baseline justify-between gap-2">
          <h4 className="text-[11px] font-black uppercase tracking-[0.08em] text-steel-600">This week&apos;s totals</h4>
          <span className="text-[11px] text-steel-400">{weekLabel}</span>
        </div>
        <div className="mb-3 flex h-2.5 overflow-hidden rounded-full bg-steel-100" aria-hidden>
          {list
            .filter((group) => !group.reject && group.qty > 0)
            .map((group) => (
              <i key={group.key} className="block h-full" style={{ width: `${(group.qty / good) * 100}%`, background: colorOf.get(group.key) }} />
            ))}
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4">
          {list.map((group) => {
            const empty = group.qty === 0;
            return (
              <div
                key={group.key}
                className={
                  empty
                    ? "rounded-lg px-2.5 py-2 opacity-50 ring-1 ring-steel-100"
                    : "rounded-lg bg-white px-2.5 py-2 shadow-[0_1px_2px_rgba(16,24,40,0.06)] ring-1 ring-[#e8edf0]"
                }
              >
                <p className="flex items-center gap-1.5 text-[10.5px] font-black uppercase tracking-[0.04em] text-steel-700">
                  <i className="h-2 w-2 shrink-0 rounded-full" style={{ background: empty ? "#9aa7b1" : colorOf.get(group.key) }} />
                  <span className="truncate" title={group.label}>{group.label}</span>
                </p>
                <p className={`mt-0.5 text-[22px] font-black tabular-nums leading-tight ${group.reject && !empty ? "text-[#b42318]" : ""}`}>
                  {group.reject && !empty ? `−${whole(group.qty)}` : whole(group.qty)}
                </p>
                <p className="flex justify-between gap-2 text-[11.5px] tabular-nums text-steel-500">
                  <span className={group.reject && !empty ? "text-[#b42318]" : ""}>{money(group.amount)}</span>
                  <em className="not-italic font-black text-steel-400">{group.reject ? (empty ? "—" : "deducted") : empty ? "—" : share(group.qty)}</em>
                </p>
              </div>
            );
          })}
        </div>
      </div>
      <div className="flex flex-col items-center justify-center rounded-[10px] bg-gradient-to-br from-[#2f7a49] to-[#1c3325] p-3 text-center text-white">
        <p className="text-[10.5px] font-black uppercase tracking-[0.1em] text-[#bfe3c9]">All types</p>
        <p className="my-1 text-[34px] font-black tabular-nums leading-none">{whole(totalQty)}</p>
        <p className="text-sm font-black tabular-nums">{money(totalAmount)}</p>
        <p className="mt-1.5 text-[10.5px] text-[#a9cdb4]">pallets this week</p>
      </div>
    </div>
  );
}
