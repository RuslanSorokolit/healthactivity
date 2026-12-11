"use client";

import { useState } from "react";
import Link from "next/link";
import clsx from "clsx";
import { Search, Swords } from "lucide-react";
import { buttonClass } from "@/components/button-class";
import { Avatar, pointsWord } from "@/components/game";
import { plural } from "@/lib/utils/dates";
import { fmt } from "@/lib/utils/num";

export interface DirectoryPerson {
  id: string;
  name: string;
  avatar: string | null;
  level: number;
  points: number;
  streak: number;
  streakToday: boolean;
  /** Only for group mates who share them. */
  steps: number | null;
  workouts: number | null;
  /** Emojis of the groups we share. */
  groups: string;
}

const norm = (s: string) => s.toLocaleLowerCase("ru").replaceAll("ё", "е").trim();

/** Everyone in the app, best week first, with a search by name. */
export function PeopleList({ people, myPoints }: { people: DirectoryPerson[]; myPoints: number | null }) {
  const [q, setQ] = useState("");
  const query = norm(q);
  const shown = query ? people.filter((p) => norm(p.name).includes(query)) : people;
  return (
    <div>
      {people.length >= 4 && (
        <label className="relative mb-2 block">
          <span className="sr-only">Найти человека</span>
          <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-3" />
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Найти по имени" className="field !pl-9" enterKeyHint="search" autoComplete="off" />
        </label>
      )}
      {shown.length === 0 ? (
        <p className="py-4 text-center text-sm text-ink-2">По запросу «{q.trim()}» никого не нашлось.</p>
      ) : (
        <ul className="-my-1 divide-y divide-line">
          {shown.map((p) => (
            <PersonItem key={p.id} p={p} myPoints={myPoints} />
          ))}
        </ul>
      )}
    </div>
  );
}

function PersonItem({ p, myPoints }: { p: DirectoryPerson; myPoints: number | null }) {
  const extras = [
    p.steps != null ? `${fmt(p.steps)} ${plural(p.steps, ["шаг", "шага", "шагов"])}` : null,
    p.workouts != null && p.workouts > 0 ? `${p.workouts} ${plural(p.workouts, ["тренировка", "тренировки", "тренировок"])}` : null,
  ].filter(Boolean);
  const gap = myPoints != null ? p.points - myPoints : null;
  return (
    <li className="flex items-center gap-3 py-3">
      <Avatar id={p.id} name={p.name} avatar={p.avatar} size={44} level={p.level} badge={false} />
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="min-w-[3.5rem] truncate font-semibold">{p.name}</span>
          <span className="shrink-0 rounded-full bg-xp/15 px-1.5 text-[11px] font-semibold text-xp">уровень {p.level}</span>
          {p.groups && (
            <span aria-label="В ваших группах" className="shrink-0 text-xs">
              {p.groups}
            </span>
          )}
        </div>
        <div className="text-xs text-ink-2">
          <b className="tabular font-semibold text-ink">{fmt(p.points)}</b> {pointsWord(p.points)} за неделю
          {p.streak > 0 && (
            <span title="Дней подряд с выполненной нормой">
              {" "}
              · <span aria-hidden className={clsx(!p.streakToday && "opacity-60 grayscale")}>🔥</span> {p.streak} {plural(p.streak, ["день", "дня", "дней"])} подряд
            </span>
          )}
        </div>
        {(extras.length > 0 || (gap != null && gap !== 0)) && (
          <div className="truncate text-xs text-ink-3">
            {gap != null && gap !== 0 && (
              <span className={gap > 0 ? "text-ink-2" : "text-good-ink"}>
                {gap > 0 ? `на ${fmt(gap)} ${pointsWord(gap)} больше, чем у вас` : `у вас на ${fmt(-gap)} ${pointsWord(-gap)} больше`}
              </span>
            )}
            {gap != null && gap !== 0 && extras.length > 0 && " · "}
            {extras.join(" · ")}
          </div>
        )}
      </div>
      <Link href={`/people/new?with=${p.id}`} aria-label={`Бросить вызов: ${p.name}`} className={clsx(buttonClass("secondary"), "min-h-9 shrink-0 px-3 text-sm max-[400px]:px-2.5")}>
        {/* Small phones: just the icon, so the name keeps its room. */}
        <Swords aria-hidden className="size-4" /> <span className="max-[400px]:sr-only">Вызвать</span>
      </Link>
    </li>
  );
}
