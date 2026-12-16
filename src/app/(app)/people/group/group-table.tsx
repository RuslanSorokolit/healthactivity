import clsx from "clsx";
import { Lock } from "lucide-react";
import type { Cell, MemberSnapshot, Row, Tone } from "@/lib/groups/table";
import { Avatar } from "@/components/game";

const TONE: Record<Tone, string> = {
  good: "text-good-ink",
  ok: "text-warning",
  low: "text-critical-ink",
};

const ROW_DOT: Partial<Record<Row["key"], string>> = {
  points: "var(--xp)",
  readiness: "var(--accent)",
  sleep: "var(--m-sleep)",
  steps: "var(--m-steps)",
  active_min: "var(--m-train)",
  workouts: "var(--m-train)",
  resting_hr: "var(--m-heart)",
  hrv: "var(--m-hrv)",
  body_battery: "var(--m-battery)",
  weight: "var(--m-weight)",
  food: "var(--m-food)",
  water: "var(--m-water)",
};

/**
 * Measures down, people across. The first column stays put while the table scrolls sideways
 * on a phone with many members. Your own column shows exactly what the others see about you.
 */
export function GroupTable({ members, rows }: { members: MemberSnapshot[]; rows: Row[] }) {
  return (
    <div className="-mx-4 overflow-x-auto sm:-mx-5 lg:-mx-6">
      <table className="w-full min-w-max border-separate border-spacing-0 text-sm">
        <caption className="sr-only">Показатели участников группы</caption>
        <thead>
          <tr>
            <th scope="col" className="sticky left-0 z-10 w-[8.5rem] bg-surface pl-4 sm:w-44 sm:pl-5 lg:pl-6">
              <span className="sr-only">Показатель</span>
            </th>
            {members.map((m) => (
              <th key={m.user_id} scope="col" className="px-2 pb-3 align-bottom font-normal last:pr-4 sm:last:pr-5 lg:last:pr-6">
                <div className="flex min-w-[4.75rem] flex-col items-center gap-1.5 text-center">
                  <Avatar id={m.user_id} name={m.name} avatar={m.avatar} size={44} level={m.level} badge={false} />
                  <span className="max-w-[7.5rem] truncate text-[13px] font-semibold text-ink">{m.is_me ? "Вы" : m.name}</span>
                </div>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className="group">
              <th scope="row" className="sticky left-0 z-10 border-t border-line bg-surface py-2.5 pl-4 pr-3 text-left align-middle font-normal sm:pl-5 lg:pl-6">
                <span className="flex items-center gap-2">
                  {ROW_DOT[r.key] && <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ background: ROW_DOT[r.key] }} />}
                  <span className="min-w-0">
                    <span className="block text-[13px] font-semibold leading-tight text-ink">{r.label}</span>
                    {r.hint && <span className="block text-[11px] leading-tight text-ink-3">{r.hint}</span>}
                  </span>
                </span>
              </th>
              {r.cells.map((c, i) => (
                <td key={members[i].user_id} className="border-t border-line px-2 py-2.5 text-center align-middle last:pr-4 sm:last:pr-5 lg:last:pr-6">
                  <CellView cell={c} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {members.length >= 4 && <p className="mt-2 px-4 text-[11px] text-ink-3 sm:hidden">Таблицу можно листать вбок.</p>}
    </div>
  );
}

function CellView({ cell }: { cell: Cell }) {
  if (cell.kind === "hidden") {
    return (
      <span className="inline-flex items-center gap-1 text-xs text-ink-3" title="Человек решил это не показывать">
        <Lock aria-hidden className="size-3.5" />
        скрыто
      </span>
    );
  }
  if (cell.kind === "empty") return <span className="text-ink-3">—</span>;
  return (
    <span className="inline-flex flex-col items-center leading-tight">
      <span
        className={clsx("tabular whitespace-nowrap text-[14px] font-semibold sm:text-[15px]", cell.tone ? TONE[cell.tone] : "text-ink", cell.best && "rounded-full bg-accent-wash px-2 py-0.5 text-accent-ink")}
        style={cell.color ? { color: cell.color } : undefined}
      >
        {cell.best && <span aria-hidden>👑 </span>}
        {cell.text}
        {cell.best && <span className="sr-only"> (лучший результат)</span>}
      </span>
      {cell.sub && <span className="mt-0.5 whitespace-nowrap text-[11px] text-ink-3">{cell.sub}</span>}
    </span>
  );
}
