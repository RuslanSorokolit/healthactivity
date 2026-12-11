import type { Metadata } from "next";
import { effectiveNutrition } from "@/lib/plan/nutrition";
import type { NutritionTargets } from "@/lib/plan/types";
import type { Targets } from "@/lib/learning/targets";
import Link from "next/link";
import { Suspense } from "react";
import { ChevronLeft, ChevronRight, Droplets, Lightbulb, Wine } from "lucide-react";
import { requireUser } from "@/lib/auth";
import type { Recommendation } from "@/lib/ai/recommendation";
import { addDays, formatDayRu, formatTimeIn, isIsoDate, localHour, nowMs } from "@/lib/utils/dates";
import { fmt } from "@/lib/utils/num";
import { Card, Split, Notice, PageHeader, PageSkeleton } from "@/components/ui";
import { Spinner } from "@/components/submit-button";
import { AutoRefresh } from "../today-client";
import { DeleteItemButton, GramsInput, MealCapture, MealTools, MealTypeSelect, RepeatChips } from "./food-client";
import { effectiveStatus, repeatCandidates } from "@/lib/food/rules";
import { AlcoholLog, type DrinkItem } from "./alcohol-client";
import { eveningOf, type DrinkKind } from "@/lib/alcohol/rules";
import { WaterBar, WaterLog, type WaterItem } from "./water-client";
import { loadWaterView } from "@/lib/water/server";
import { litres, paceHint } from "@/lib/water/rules";

export const metadata: Metadata = { title: "Еда" };
// Claude analyses the photo right after the server action answers (after()).
export const maxDuration = 300;

export default function FoodPage({ searchParams }: PageProps<"/food">) {
  return (
    <>
      <PageHeader title="Еда" subtitle="Сфотографируйте тарелку: Claude посчитает калории и БЖУ. Всё можно поправить." />
      <Suspense fallback={<PageSkeleton />}>
        <Food searchParams={searchParams} />
      </Suspense>
    </>
  );
}

interface MealRow {
  id: string;
  eaten_at: string;
  meal_type: string | null;
  title: string | null;
  note: string | null;
  photo_path: string | null;
  status: string;
  ai_comment: string | null;
  ai_confidence: number | null;
  tip: string | null;
  error: string | null;
  updated_at: string;
  kcal: number;
  protein_g: number;
  fat_g: number;
  carbs_g: number;
  fiber_g: number;
  meal_items: Array<{ id: string; name: string; grams: number; kcal_per_100g: number; protein_per_100g: number; fat_per_100g: number; carbs_per_100g: number; confidence: number | null; edited: boolean; position: number }>;
}

async function Food({ searchParams }: { searchParams: PageProps<"/food">["searchParams"] }) {
  const { supabase, userId, today, profile } = await requireUser();
  const sp = await searchParams;
  const raw = typeof sp.date === "string" ? sp.date : "";
  const date = isIsoDate(raw) && raw <= today && raw >= addDays(today, -30) ? raw : today;
  const isToday = date === today;

  // Drinks after midnight still belong to last night, so today's list may show yesterday's evening.
  const evening = isToday ? eveningOf(profile.timezone, new Date()) : date;
  const [mealsRes, recRes, planRes, learnRes, drinksRes, recentRes, water] = await Promise.all([
    supabase
      .from("meals")
      .select("id, eaten_at, meal_type, title, note, photo_path, status, ai_comment, ai_confidence, tip, error, updated_at, kcal, protein_g, fat_g, carbs_g, fiber_g, meal_items(id, name, grams, kcal_per_100g, protein_per_100g, fat_per_100g, carbs_per_100g, confidence, edited, position)")
      .eq("user_id", userId)
      .eq("local_date", date)
      .order("eaten_at", { ascending: true }),
    supabase.from("recommendations").select("content").eq("user_id", userId).eq("date", date).eq("kind", "daily").maybeSingle(),
    supabase.from("plans").select("targets").eq("user_id", userId).eq("status", "active").maybeSingle(),
    supabase.from("learning").select("targets").eq("user_id", userId).maybeSingle(),
    supabase
      .from("alcohol_drinks")
      .select("id, date, drank_at, kind, volume_ml, abv, count, std_drinks, kcal")
      .eq("user_id", userId)
      .in("date", [...new Set([evening, date])])
      .order("drank_at", { ascending: true }),
    supabase
      .from("meals")
      .select("id, title, kcal, local_date, eaten_at")
      .eq("user_id", userId)
      .eq("status", "ready")
      .gte("local_date", addDays(today, -30))
      .order("eaten_at", { ascending: false })
      .limit(80),
    loadWaterView(supabase, userId, profile, date),
  ]);
  const waterItems: WaterItem[] = water.entries.map((w) => ({
    id: w.id,
    kind: w.kind,
    volume_ml: w.volume_ml,
    caffeine_mg: w.caffeine_mg,
    kcal: w.kcal,
    source: w.source ?? "manual",
    time: formatTimeIn(profile.timezone, w.logged_at),
  }));
  const waterHint = isToday ? paceHint(water.day.ml, water.target.ml, localHour(profile.timezone)) : null;
  const drinkRows = (drinksRes.data ?? []) as Array<{ id: string; date: string; drank_at: string; kind: DrinkKind; volume_ml: number; abv: number; count: number; std_drinks: number; kcal: number }>;
  const drinks: DrinkItem[] = drinkRows
    .filter((d) => d.date === evening)
    .map((d) => ({
      id: d.id,
      kind: d.kind,
      volume_ml: Number(d.volume_ml),
      abv: Number(d.abv),
      count: Number(d.count),
      std_drinks: Number(d.std_drinks),
      kcal: Number(d.kcal),
      time: formatTimeIn(profile.timezone, d.drank_at),
    }));
  const alcoholKcal = drinkRows.filter((d) => d.date === date).reduce((s, d) => s + Number(d.kcal), 0);
  const now = nowMs();
  const meals = ((mealsRes.data ?? []) as unknown as MealRow[]).map((m) => ({ ...m, status: effectiveStatus(m.status, m.updated_at, now) }));
  const repeats = repeatCandidates(
    (recentRes.data ?? []).map((m) => ({ ...m, kcal: Number(m.kcal) })),
    date,
  ).map((m) => ({ id: m.id, title: m.title!, kcal: m.kcal }));
  // The day's advice sets the target; without it, the plan's numbers.
  const planNutrition = effectiveNutrition(
    (planRes.data?.targets as { nutrition?: NutritionTargets } | undefined)?.nutrition,
    (learnRes.data?.targets as Targets | undefined)?.kcal?.value,
  );
  const target =
    (recRes.data?.content as Recommendation | undefined)?.nutrition ?? (planNutrition ? { kcal_target: planNutrition.kcal, protein_g: planNutrition.protein_g } : undefined);

  const paths = meals.map((m) => m.photo_path).filter((p): p is string => Boolean(p));
  const urls = new Map<string, string>();
  if (paths.length) {
    const { data } = await supabase.storage.from("meal-photos").createSignedUrls(paths, 3600);
    for (const s of data ?? []) if (s.path && s.signedUrl) urls.set(s.path, s.signedUrl);
  }

  const ready = meals.filter((m) => m.status === "ready");
  const total = {
    kcal: ready.reduce((s, m) => s + Number(m.kcal), 0) + alcoholKcal + water.day.kcal,
    protein: ready.reduce((s, m) => s + Number(m.protein_g), 0),
    fat: ready.reduce((s, m) => s + Number(m.fat_g), 0),
    carbs: ready.reduce((s, m) => s + Number(m.carbs_g), 0),
  };
  const analyzing = meals.some((m) => m.status === "analyzing");

  return (
    <div className="space-y-4 lg:space-y-5">
      {analyzing && <AutoRefresh seconds={5} maxMinutes={3} />}
      <nav aria-label="День" className="flex items-center justify-between">
        <Link href={`/food?date=${addDays(date, -1)}`} aria-label="Предыдущий день" className="flex size-10 items-center justify-center rounded-2xl border border-line-2 bg-surface-2 hover:bg-surface-3">
          <ChevronLeft className="size-5" />
        </Link>
        <span className="font-semibold">{isToday ? "Сегодня" : formatDayRu(date, { weekday: true })}</span>
        {isToday ? (
          <span className="size-10" />
        ) : (
          <Link href={addDays(date, 1) >= today ? "/food" : `/food?date=${addDays(date, 1)}`} aria-label="Следующий день" className="flex size-10 items-center justify-center rounded-2xl border border-line-2 bg-surface-2 hover:bg-surface-3">
            <ChevronRight className="size-5" />
          </Link>
        )}
      </nav>

      <Split
        asideFirst
        sticky
        aside={
        <Card title="Итого за день">
          <div className="space-y-3">
            <Meter label="Калории" value={total.kcal} target={target?.kcal_target} unit="ккал" color="var(--m-food)" />
            {(alcoholKcal > 0 || water.day.kcal > 0) && (
              <p className="-mt-1 text-xs text-ink-2">
                в том числе {[water.day.kcal > 0 && `напитки ${fmt(water.day.kcal)} ккал`, alcoholKcal > 0 && `алкоголь ${fmt(alcoholKcal)} ккал`].filter(Boolean).join(", ")}
              </p>
            )}
            <Meter label="Белок" value={total.protein} target={target?.protein_g} unit="г" color="var(--m-hrv)" />
            <WaterBar ml={water.day.ml} target={water.target.ml} />
            <p className="text-sm text-ink-2">
              Жиры {fmt(total.fat)} г · углеводы {fmt(total.carbs)} г
              {planNutrition && <> из {fmt(planNutrition.fat_g)} и {fmt(planNutrition.carbs_g)} г по плану</>}
              {!target && (
                <>
                  {" "}
                  · цель по калориям появится с утренним советом или{" "}
                  <Link href="/plan" className="text-accent-ink underline">
                    планом
                  </Link>
                </>
              )}
            </p>
          </div>
        </Card>
        }
      >
      <Card title={isToday ? "Что вы съели?" : `Добавить еду за ${formatDayRu(date)}`}>
        <MealCapture date={date} />
        {repeats.length > 0 && (
          <div className="mt-4 border-t border-line pt-4">
            <RepeatChips items={repeats} date={date} />
          </div>
        )}
      </Card>

      {meals.map((m) => (
        <Card key={m.id}>
          <div className="flex gap-3">
            {m.photo_path && urls.get(m.photo_path) && (
              <a href={urls.get(m.photo_path)} target="_blank" rel="noreferrer" className="shrink-0" aria-label="Открыть фото">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={urls.get(m.photo_path)} alt={m.title ?? "Фото еды"} className="size-20 rounded-2xl object-cover sm:size-24" />
              </a>
            )}
            <div className="min-w-0 flex-1">
              <MealTypeSelect mealId={m.id} value={m.meal_type} time={formatTimeIn(profile.timezone, m.eaten_at)} />
              <div className="text-[17px] font-bold leading-snug tracking-tight">{m.title ?? (m.status === "analyzing" ? "Новый приём пищи" : m.note) ?? "Без названия"}</div>
              {m.status === "ready" && (
                <div className="tabular mt-1 text-sm">
                  <span className="font-semibold">{fmt(m.kcal)} ккал</span>
                  <span className="text-ink-2">
                    {" "}
                    · Б {fmt(m.protein_g)} · Ж {fmt(m.fat_g)} · У {fmt(m.carbs_g)}
                  </span>
                </div>
              )}
              {m.status === "analyzing" && (
                <p className="mt-1 flex items-center gap-2 text-sm text-ink-2">
                  <Spinner /> Claude считает калории…
                </p>
              )}
            </div>
          </div>
          {m.status === "failed" && m.error && (
            <div className="mt-3">
              <Notice tone="warn">{m.error}</Notice>
            </div>
          )}
          {m.status === "stale" && (
            <div className="mt-3">
              <Notice tone="warn">Ответ от Claude не пришёл. Нажмите «Пересчитать».</Notice>
            </div>
          )}
          {m.meal_items.length > 0 && m.status !== "analyzing" && (
            <ul className="mt-3 divide-y divide-line">
              {[...m.meal_items]
                .sort((a, b) => a.position - b.position)
                .map((i) => {
                  const g = Number(i.grams) / 100;
                  return (
                    <li key={i.id} className="flex items-center gap-2 py-2">
                      <div className="min-w-0 flex-1">
                        <div className="text-sm leading-snug">
                          {i.name}
                          {i.confidence != null && i.confidence < 0.5 && !i.edited && <span className="ml-1 text-xs text-warning">· проверьте</span>}
                        </div>
                        <div className="tabular text-xs text-ink-2">
                          {fmt(g * Number(i.kcal_per_100g))} ккал · Б {fmt(g * Number(i.protein_per_100g))} · Ж {fmt(g * Number(i.fat_per_100g))} · У {fmt(g * Number(i.carbs_per_100g))}
                        </div>
                      </div>
                      <GramsInput itemId={i.id} grams={Number(i.grams)} />
                      <DeleteItemButton itemId={i.id} />
                    </li>
                  );
                })}
            </ul>
          )}
          {m.status === "ready" && m.tip && (
            <p className="mt-3 flex gap-2 rounded-2xl bg-accent-wash px-3 py-2.5 text-sm leading-relaxed">
              <Lightbulb aria-hidden className="mt-0.5 size-4 shrink-0 text-accent-ink" />
              <span>{m.tip}</span>
            </p>
          )}
          {m.ai_comment && m.status === "ready" && <p className="mt-2 text-xs leading-relaxed text-ink-2">{m.ai_comment}</p>}
          {m.status !== "analyzing" && <MealTools mealId={m.id} ready={m.status === "ready" && m.meal_items.length > 0} canRetry={Boolean(m.photo_path || m.note)} />}
        </Card>
      ))}

      <Card
        title="Вода и напитки"
        eyebrow={
          <span className="text-m-water">
            <Droplets aria-hidden className="inline size-3.5" /> {litres(water.day.ml)} из {litres(water.target.ml)} л
          </span>
        }
      >
        {waterHint && (
          <div className="mb-3">
            <Notice tone="info">{waterHint}</Notice>
          </div>
        )}
        <WaterLog date={isToday ? undefined : date} entries={waterItems} />
        {(water.day.caffeine_mg >= 300 || water.day.caffeine_late_mg >= 80 || water.day.sugar_g >= 25) && (
          <ul className="mt-3 space-y-1 text-xs text-ink-2">
            {water.day.caffeine_mg >= 300 && (
              <li>☕ Кофеина {water.day.caffeine_mg} мг{water.day.caffeine_mg > 400 ? ": больше безопасных 400 мг в день" : ": близко к безопасному пределу 400 мг в день"}.</li>
            )}
            {water.day.caffeine_late_mg >= 80 && <li>🌙 {water.day.caffeine_late_mg} мг кофеина после 14:00: он действует 5–6 часов и может укоротить сон.</li>}
            {water.day.sugar_g >= 25 && <li>🍬 В напитках около {water.day.sugar_g} г сахара. ВОЗ советует меньше 25–50 г свободного сахара в день из всех источников.</li>}
          </ul>
        )}
        <details className="mt-3 border-t border-line pt-3 text-sm">
          <summary className="cursor-pointer list-none font-semibold text-accent-ink">Откуда цель {litres(water.target.ml)} л →</summary>
          <ul className="mt-2 space-y-1 text-ink-2">
            {water.target.parts.map((p) => (
              <li key={p.label} className="flex justify-between gap-3">
                <span>{p.label}</span>
                <span className="tabular shrink-0">+{litres(p.ml)} л</span>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-ink-3">
            Это только напитки: ещё около пятой части воды приходит с едой. Считаются все напитки, кроме алкоголя: чай и кофе восполняют жидкость почти так же, как вода. Простая проверка: светлая, соломенного цвета моча означает, что воды достаточно. Не пейте больше литра в час: при долгих тренировках в жару лучше вода с электролитами.
          </p>
        </details>
      </Card>

      <Card
        title="Алкоголь"
        eyebrow={
          <span className="text-m-train">
            <Wine aria-hidden className="inline size-3.5" /> {isToday ? (evening === today ? "Сегодня" : "Этот вечер") : formatDayRu(evening)}
          </span>
        }
      >
        <AlcoholLog logTo={isToday ? "now" : date} yesterday={isToday && evening === today ? addDays(today, -1) : null} drinks={drinks} />
      </Card>
      </Split>
    </div>
  );
}

function Meter({ label, value, target, unit, color }: { label: string; value: number; target?: number | null; unit: string; color: string }) {
  const frac = target ? Math.min(1, value / target) : null;
  const over = target != null && value > target * 1.05;
  return (
    <div>
      <div className="flex items-baseline justify-between text-sm">
        <span className="font-medium">{label}</span>
        <span className="tabular">
          <span className="font-semibold">{fmt(value)}</span>
          {target ? <span className="text-ink-2"> из {fmt(target)} {unit}</span> : <span className="text-ink-2"> {unit}</span>}
        </span>
      </div>
      {frac != null && (
        <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-white/[0.07]" role="img" aria-label={`${label}: ${fmt(value)} из ${fmt(target)} ${unit}${over ? ", больше цели" : ""}`}>
          <div className="h-full rounded-full" style={{ width: `${Math.max(2, frac * 100)}%`, background: over ? "var(--serious)" : color }} />
        </div>
      )}
      {over && <p className="mt-1 text-xs text-ink-2">⚠️ Больше цели на {fmt(value - target!)} {unit}</p>}
    </div>
  );
}
