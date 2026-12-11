"use client";

import clsx from "clsx";
import { useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ChevronDown } from "lucide-react";
import { findTz, makeTzOption, matchTz, sortTzOptions, tzLabel, tzSeasonNote, formatOffset, type TzOption } from "@/lib/profile/timezones";

const noSubscribe = () => () => {};
const deviceZone = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
};
// Current minute, re-read every 20 s; null on the server so the clock never mismatches on hydration.
const subscribeMinute = (cb: () => void) => {
  const t = setInterval(cb, 20_000);
  return () => clearInterval(t);
};
const currentMinute = () => Math.floor(Date.now() / 60_000);

/** "13:59, пятница" in that zone. */
function clockIn(id: string, minute: number): string | null {
  try {
    const at = new Date(minute * 60_000);
    const time = new Intl.DateTimeFormat("ru", { timeZone: id, hour: "2-digit", minute: "2-digit" }).format(at);
    const day = new Intl.DateTimeFormat("ru", { timeZone: id, weekday: "long" }).format(at);
    return `${time}, ${day}`;
  } catch {
    return null;
  }
}

/**
 * Time-zone field: a button with "UTC+8 · Куала-Лумпур, Малайзия" that opens a searchable list of
 * every zone, west → east. Submits the IANA name in a hidden input. `preferDevice` starts from the
 * phone's own zone (sign-up); otherwise a one-tap hint appears when the phone is elsewhere.
 */
export function TimezonePicker({
  options,
  initial,
  preferDevice = false,
  name = "timezone",
}: {
  options: TzOption[];
  initial: string;
  preferDevice?: boolean;
  name?: string;
}) {
  const rawDevice = useSyncExternalStore(noSubscribe, deviceZone, () => null);
  const minute = useSyncExternalStore(subscribeMinute, currentMinute, () => null);
  const [chosen, setChosen] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const listRef = useRef<HTMLUListElement>(null);

  // A zone the list lacks (rare browser names) still gets an option so it can be shown and saved.
  const list = useMemo(() => {
    const extra = [initial, rawDevice].filter((z): z is string => !!z && !findTz(options, z));
    if (!extra.length) return options;
    const made = extra.flatMap((z) => {
      try {
        return [makeTzOption(z)];
      } catch {
        return [];
      }
    });
    return sortTzOptions([...options, ...made.filter((o, i) => made.findIndex((x) => x.id === o.id) === i)]);
  }, [options, initial, rawDevice]);

  const device = findTz(list, rawDevice);
  const start = findTz(list, initial) ?? list.find((o) => o.id === "Asia/Kuala_Lumpur") ?? list[0];
  const current = findTz(list, chosen) ?? (preferDevice && device ? device : start);
  const shown = useMemo(() => list.filter((o) => matchTz(o, query)), [list, query]);
  const note = tzSeasonNote(current);
  const clock = minute !== null ? clockIn(current.id, minute) : null;

  const pick = (id: string) => {
    setChosen(id);
    setOpen(false);
    setQuery("");
  };

  const toggle = () => {
    const next = !open;
    setOpen(next);
    if (next) {
      // Start the list at the current zone, with its neighbours around it.
      requestAnimationFrame(() => {
        const ul = listRef.current;
        const el = ul?.querySelector<HTMLElement>("[data-selected=true]");
        if (ul && el) ul.scrollTop = el.offsetTop - ul.clientHeight / 2 + el.clientHeight / 2;
      });
    }
  };

  return (
    <div>
      <input type="hidden" name={name} value={current.id} />
      <button
        type="button"
        onClick={toggle}
        aria-expanded={open}
        className="field flex w-full items-center justify-between gap-3 text-left"
      >
        <span className="min-w-0 leading-snug">
          <span className="font-semibold tabular-nums">{formatOffset(current.o)}</span>
          <span className="text-ink-2"> · </span>
          {current.n}
        </span>
        <ChevronDown aria-hidden className={clsx("size-5 shrink-0 text-ink-2 transition", open && "rotate-180")} />
      </button>
      {(clock || note) && (
        <span className="mt-1.5 block text-xs text-ink-3">
          {clock && <>Сейчас там {clock}</>}
          {clock && note && " · "}
          {note}
        </span>
      )}
      {!preferDevice && device && device.id !== current.id && !open && (
        <button type="button" onClick={() => pick(device.id)} className="mt-2 block text-left text-sm font-medium text-accent-ink underline-offset-4 hover:underline">
          Телефон сейчас в другом поясе: {tzLabel(device)}. Выбрать его →
        </button>
      )}
      {open && (
        <div className="mt-2 rounded-2xl border border-line bg-surface-2 p-2">
          <input
            className="field"
            type="search"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              if (listRef.current) listRef.current.scrollTop = 0;
            }}
            onKeyDown={(e) => {
              // Enter picks the first match and never submits or steps the surrounding form.
              if (e.key === "Escape" || e.key === "Enter") {
                e.preventDefault();
                e.stopPropagation();
              }
              if (e.key === "Escape") setOpen(false);
              if (e.key === "Enter" && shown.length) pick(shown[0].id);
            }}
            placeholder="Город, страна или +8"
            aria-label="Поиск часового пояса"
            enterKeyHint="search"
          />
          <ul ref={listRef} role="listbox" aria-label="Часовые пояса" className="relative mt-2 max-h-72 overflow-y-auto overscroll-contain">
            {shown.map((o) => {
              const selected = o.id === current.id;
              const season = tzSeasonNote(o);
              return (
                <li key={o.id} role="option" aria-selected={selected} data-selected={selected}>
                  <button
                    type="button"
                    onClick={() => pick(o.id)}
                    className={clsx(
                      "flex w-full items-baseline gap-3 rounded-xl px-3 py-2.5 text-left text-sm transition hover:bg-white/5",
                      selected && "bg-white/10",
                    )}
                  >
                    <span className={clsx("w-20 shrink-0 font-semibold tabular-nums", selected ? "text-accent-ink" : "text-ink-2")}>{formatOffset(o.o)}</span>
                    <span className="min-w-0 flex-1">
                      {o.n}
                      {season && <span className="block text-xs text-ink-3">{season}</span>}
                    </span>
                    {selected && (
                      <span aria-hidden className="text-accent-ink">
                        ✓
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
            {!shown.length && <li className="px-3 py-4 text-sm text-ink-2">Ничего не нашлось. Попробуйте город покрупнее, страну или смещение, например +3.</li>}
          </ul>
        </div>
      )}
    </div>
  );
}
