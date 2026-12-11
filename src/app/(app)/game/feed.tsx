import type { ReactNode } from "react";
import { awardDef } from "@/lib/game/engine";
import { formatRecord, workoutLabel } from "@/lib/game/labels";
import type { RecordFormat } from "@/lib/game/records";
import type { FeedItem } from "@/lib/game/queries";
import { formatDayRu, formatMinutes, plural } from "@/lib/utils/dates";
import { fmt } from "@/lib/utils/num";
import { Avatar, AwardMedal, tierName } from "@/components/game";
import { ReactionBar } from "./game-client";
import { RemoveWorkoutPhoto, WorkoutPhotoButton } from "./feed-photo";
import { photoUrl } from "@/lib/photos";
import { SEASON_TIERS } from "@/lib/game/seasons";

const WORKOUT_EMOJI: Record<string, string> = {
  run: "🏃", ride: "🚴", walk: "🚶", hike: "🥾", swim: "🏊", strength: "🏋️", hiit: "⚡", mobility: "🧘", cardio: "❤️‍🔥", other: "💪",
};

export function timeAgo(iso: string, now: number, tz: string): string {
  const diff = Math.max(0, now - Date.parse(iso)) / 60_000;
  if (diff < 2) return "только что";
  if (diff < 60) return `${Math.round(diff)} мин назад`;
  if (diff < 24 * 60) return `${Math.round(diff / 60)} ч назад`;
  if (diff < 48 * 60) return "вчера";
  const local = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));
  return formatDayRu(local);
}

function describe(item: FeedItem): { icon: ReactNode; text: ReactNode; sub?: ReactNode } {
  const p = item.payload;
  switch (item.kind) {
    case "award": {
      const def = awardDef(String(p.code));
      const tier = Number(p.tier);
      if (!def) return { icon: "🏅", text: "Новая награда" };
      const tn = tierName(tier, def.tiers.length);
      return {
        icon: <AwardMedal def={def} tier={tier} size={40} />,
        text: (
          <>
            Новая награда <b>«{def.title}»</b>
            {tn && <span className="text-ink-2"> · {tn.toLowerCase()}</span>}
          </>
        ),
        sub: def.what(def.tiers[tier - 1]),
      };
    }
    case "awards": {
      const items = (p.items as Array<{ code: string; tier: number }>) ?? [];
      return {
        icon: "🏅",
        text: (
          <>
            Сразу <b>{items.length}</b> {plural(items.length, ["награда", "награды", "наград"])}
          </>
        ),
        sub: items.map((i) => awardDef(i.code)?.emoji ?? "🏅").join(" "),
      };
    }
    case "level":
      return {
        icon: "⭐",
        text: (
          <>
            Новый уровень: <b>{String(p.level)}</b> · {String(p.title ?? "")}
          </>
        ),
      };
    case "streak": {
      const d = Number(p.days);
      return {
        icon: "🔥",
        text: (
          <>
            Серия <b>{d}</b> {plural(d, ["день", "дня", "дней"])} подряд
          </>
        ),
        sub: "Каждый день с нормой очков",
      };
    }
    case "record":
      return {
        icon: "🏅",
        text: (
          <>
            Рекорд! {String(p.label)}: <b>{formatRecord(Number(p.value), p.format as RecordFormat)}</b>
          </>
        ),
        sub: p.previous != null ? `Прежний: ${formatRecord(Number(p.previous), p.format as RecordFormat)}` : undefined,
      };
    case "workout": {
      const type = String(p.type ?? "other");
      const parts = [p.distance_km ? `${fmt(Number(p.distance_km), 1)} км` : null, p.duration_min ? formatMinutes(Number(p.duration_min)) : null].filter(Boolean);
      return {
        icon: WORKOUT_EMOJI[type] ?? "💪",
        text: (
          <>
            {workoutLabel(type)}
            {parts.length > 0 && <b> · {parts.join(" · ")}</b>}
          </>
        ),
        sub: p.name && String(p.name) !== workoutLabel(type) ? String(p.name) : undefined,
      };
    }
    case "challenge_won": {
      const players = Number(p.players ?? 0);
      const together = Number(p.winners ?? 1) > 1;
      return {
        icon: "🏆",
        text: (
          <>
            {together ? "Среди победителей вызова" : "Победа в вызове"} <b>«{String(p.title ?? "")}»</b>
          </>
        ),
        sub: players > 1 ? `${players} ${plural(players, ["участник", "участника", "участников"])}` : undefined,
      };
    }
    case "season": {
      const rank = p.rank != null ? Number(p.rank) : null;
      const tier = SEASON_TIERS[Number(p.tier ?? 0) - 1];
      const players = Number(p.players ?? 0);
      return {
        icon: rank != null && rank <= 3 ? ["🥇", "🥈", "🥉"][rank - 1] : (tier?.emoji ?? "🏅"),
        text: (
          <>
            Сезон <b>«{String(p.name ?? "")}»</b>: {rank != null && rank <= 3 ? <b>{rank}-е место</b> : null}
            {rank != null && rank <= 3 && tier ? ", " : null}
            {tier ? <>ранг <b>{tier.name.toLowerCase()}</b></> : null}
          </>
        ),
        sub: players > 1 ? `Из ${players} ${plural(players, ["участника", "участников", "участников"])}` : undefined,
      };
    }
    case "joined":
      return { icon: "👋", text: "Теперь в группе. Поприветствуйте!" };
    default:
      return { icon: "✨", text: "Событие" };
  }
}

export function FeedList({ items, meId, now, tz }: { items: FeedItem[]; meId: string; now: number; tz: string }) {
  if (!items.length) {
    return <p className="text-sm text-ink-2">Здесь появятся тренировки, рекорды и награды участников. Ставьте реакции, чтобы поддержать друг друга.</p>;
  }
  return (
    <ul className="divide-y divide-line">
      {items.map((item) => {
        const d = describe(item);
        const own = item.user_id === meId;
        return (
          <li key={item.id} className="flex gap-3 py-3">
            <Avatar id={item.user_id} name={item.author.name} avatar={item.author.avatar} size={40} level={item.author.level} badge={false} />
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline justify-between gap-2">
                <span className="truncate text-sm font-semibold">
                  {own ? "Вы" : item.author.name}
                  {own && item.visibility === "private" && <span className="ml-1.5 text-xs font-normal text-ink-3">видно только вам</span>}
                </span>
                <span className="shrink-0 text-xs text-ink-3">{timeAgo(item.created_at, now, tz)}</span>
              </div>
              <div className="mt-1 flex items-start gap-2.5">
                <span aria-hidden className="flex size-10 shrink-0 items-center justify-center text-2xl">
                  {d.icon}
                </span>
                <div className="min-w-0 pt-0.5">
                  <p className="text-[15px] leading-snug">{d.text}</p>
                  {d.sub && <p className="mt-0.5 text-xs text-ink-2">{d.sub}</p>}
                </div>
              </div>
              {item.photo && (
                <div className="relative mt-2 w-full max-w-sm overflow-hidden rounded-2xl bg-surface-2">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={photoUrl(item.photo)}
                    alt={own ? "Ваше фото с тренировки" : `Фото с тренировки: ${item.author.name}`}
                    loading="lazy"
                    decoding="async"
                    className="aspect-[4/5] w-full object-cover"
                  />
                  {own && <RemoveWorkoutPhoto eventId={item.id} />}
                </div>
              )}
              {own && item.kind === "workout" && !item.photo && now - Date.parse(item.created_at) < 3 * 86_400_000 && <WorkoutPhotoButton eventId={item.id} shared={item.visibility === "groups"} />}
              {item.visibility === "groups" && <ReactionBar eventId={item.id} reactions={item.reactions} own={own} />}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
