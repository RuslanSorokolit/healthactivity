import type { Metadata } from "next";
import { effectiveNutrition } from "@/lib/plan/nutrition";
import type { NutritionTargets } from "@/lib/plan/types";
import type { Targets } from "@/lib/learning/targets";
import Link from "next/link";
import { Suspense } from "react";
import { ChevronLeft, ChevronRight, Wine } from "lucide-react";
import { requireUser } from "@/lib/auth";
import type { Recommendation } from "@/lib/ai/recommendation";
import { addDays, formatDayRu, formatTimeIn, isIsoDate } from "@/lib/utils/dates";
import { fmt } from "@/lib/utils/num";
import { Card, Split, Notice, PageHeader, PageSkeleton } from "@/components/ui";
import { Spinner } from "@/components/submit-button";
import { AutoRefresh } from "../today-client";
import { AddItemForm, AddMealForm, DeleteItemButton, GramsInput, MealActions } from "./food-client";
import { AlcoholLog, type DrinkItem } from "./alcohol-client";
import { eveningOf, type DrinkKind } from "@/lib/alcohol/rules";

export const metadata: Metadata = { title: "Еда" };
// Claude analyses the photo inside the server action.
export const maxDuration = 120;

export default function FoodPage({ searchParams }: PageProps<"/food">) {
  return (
    <>
      <PageHeader title="Еда" subtitle="Фото тарелки → калории и БЖУ. Граммовку можно поправить." />
      <Suspense fallback={<PageSkeleton />}>
        <Food searchParams={searchParams} />
      </Suspense>
    </>
  );
}

const MEAL_LABEL: Record<string, string> = { breakfast: "Завтрак", lunch: "Обед", dinner: "Ужин", snack: "Перекус" };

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
  error: string | null;
  kcal: number;
  protein_g: number;
  fat_g: number;
  carbs_g: number;
  fiber_g: number;
  meal_items: Array<{ id: string; name: string; grams: number; kcal_per_100g: number; protein_per_100g: number; confidence: number | null; edited: boolean; position: number }>;
}

async function Food({ searchParams }: { searchParams: PageProps<"/food">["searchParams"] }) {
  const { supabase, userId, today, profile } = await requireUser();
  const sp = await searchParams;
  const raw = typeof sp.date === "string" ? sp.date : "";
  const date = isIsoDate(raw) && raw <= today && raw >= addDays(today, -30) ? raw : today;
  const isToday = date === today;

  // Drinks after midnight still belong to last night, so today's list may show yesterday's evening.
  const evening = isToday ? eveningOf(profile.timezone, new Date()) : date;
  const [mealsRes, recRes, planRes, learnRes, drinksRes] = await Promise.all([
    supabase
      .from("meals")
      .select("id, eaten_at, meal_type, title, note, photo_path, status, ai_comment, ai_confidence, error, kcal, protein_g, fat_g, carbs_g, fiber_g, meal_items(id, name, grams, kcal_per_100g, protein_per_100g, confidence, edited, position)")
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
  ]);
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
  const meals = (mealsRes.data ?? []) as unknown as MealRow[];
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
    kcal: ready.reduce((s, m) => s + Number(m.kcal), 0) + alcoholKcal,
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
            <Meter label="Белок" value={total.protein} target={target?.protein_g} unit="г" color="var(--m-hrv)" />
            {alcoholKcal > 0 && <p className="-mt-1 text-xs text-ink-2">в том числе алкоголь {fmt(alcoholKcal)} ккал</p>}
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
      <Card title="Добавить еду">
        <AddMealForm date={date} isToday={isToday} />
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

      {meals.map((m) => (
        <Card key={m.id}>
          <div className="flex gap-3">
            {m.photo_path && urls.get(m.photo_path) && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={urls.get(m.photo_path)} alt={m.title ?? "Фото еды"} className="size-20 shrink-0 rounded-2xl object-cover" />
            )}
            <div className="min-w-0 flex-1">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-xs text-ink-2">
                    {m.meal_type ? MEAL_LABEL[m.meal_type] : "Приём пищи"} · {formatTimeIn(profile.timezone, m.eaten_at)}
                  </div>
                  <div className="truncate text-[17px] font-bold tracking-tight">{m.title ?? m.note ?? "Без названия"}</div>
                </div>
                <MealActions mealId={m.id} canRetry={m.status !== "analyzing" && Boolean(m.photo_path || m.note)} />
              </div>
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
                  <Spinner /> Claude считает…
                </p>
              )}
            </div>
          </div>
          {m.status === "failed" && m.error && (
            <div className="mt-2">
              <Notice tone="warn">{m.error}</Notice>
            </div>
          )}
          {m.meal_items.length > 0 && (
            <ul className="mt-3 divide-y divide-line">
              {[...m.meal_items]
                .sort((a, b) => a.position - b.position)
                .map((i) => (
                  <li key={i.id} className="flex items-center gap-2 py-1.5">
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm">
                        {i.name}
                        {i.confidence != null && i.confidence < 0.5 && !i.edited && <span className="ml-1 text-xs text-ink-2">(проверьте)</span>}
                      </div>
                      <div className="tabular text-xs text-ink-2">
                        {fmt((Number(i.grams) * Number(i.kcal_per_100g)) / 100)} ккал · белок {fmt((Number(i.grams) * Number(i.protein_per_100g)) / 100)} г
                      </div>
                    </div>
                    <GramsInput itemId={i.id} grams={Number(i.grams)} />
                    <DeleteItemButton itemId={i.id} />
                  </li>
                ))}
            </ul>
          )}
          {m.ai_comment && m.status === "ready" && <p className="mt-2 text-xs text-ink-2">{m.ai_comment}</p>}
          {m.status !== "analyzing" && <AddItemForm mealId={m.id} />}
        </Card>
      ))}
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
