import type { Metadata } from "next";
import { Suspense } from "react";
import { requireUser } from "@/lib/auth";
import { dailyWeights, loadWeights } from "@/lib/data/days";
import { projectedDate, smoothed, weeklyTrend } from "@/lib/metrics/weight";
import { addDays, dateRange, formatDayRu, shortDateRu } from "@/lib/utils/dates";
import { round } from "@/lib/utils/num";
import { Card, PageHeader, PageSkeleton, Split, Stat } from "@/components/ui";
import { METRIC_COLORS } from "@/lib/metric-colors";
import { LineBandChart } from "@/components/charts";
import { ClearGoalButton, DeleteWeightButton, GoalForm, WeightForm } from "./body-client";
import { ProgressPhotos, type ProgressPhoto } from "./progress-photos";
import { photoUrl } from "@/lib/photos";
import { dedupeWeighings, loadComposition } from "@/lib/body/composition";
import { CompositionCard } from "./composition-card";
import { loadWaist } from "@/lib/body/waist";
import { WaistCard } from "./waist-card";

export const metadata: Metadata = { title: "Вес" };

export default function BodyPage() {
  return (
    <>
      <PageHeader title="Вес" subtitle="Записывайте вес 2–3 раза в неделю, утром" />
      <Suspense fallback={<PageSkeleton />}>
        <Body />
      </Suspense>
    </>
  );
}

const kg = (v: number | null | undefined, digits = 1) => (v == null ? "—" : `${round(v, digits).toString().replace(".", ",")} кг`);
const signed = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(round(v, 1)).toString().replace(".", ",")}`;

async function Body() {
  const { supabase, userId, today, profile } = await requireUser();
  const from = addDays(today, -179);
  const [allPoints, goalRes, photosRes, composition, waist] = await Promise.all([
    loadWeights(supabase, userId, from, today),
    supabase.from("goals").select("target_value, start_value, start_date, target_date, rate_per_week").eq("user_id", userId).eq("kind", "weight").eq("active", true).maybeSingle(),
    supabase.from("body_photos").select("id, taken_on, path, weight_kg").eq("user_id", userId).order("taken_on").order("created_at").limit(200),
    loadComposition(supabase, userId, addDays(today, -365), today).catch(() => []),
    loadWaist(supabase, userId, addDays(today, -365), today).catch(() => []),
  ]);
  // The scale app may also write the same weighing to Apple Health or Garmin: show it once.
  const points = dedupeWeighings(allPoints);
  const age = profile.birth_year ? Number(today.slice(0, 4)) - Number(profile.birth_year) : null;
  const photos: ProgressPhoto[] = (photosRes.data ?? []).map((p) => ({
    id: p.id,
    url: photoUrl(p.path),
    taken_on: p.taken_on,
    weight_kg: p.weight_kg != null ? Number(p.weight_kg) : null,
  }));
  const daily = dailyWeights(points);
  const latest = daily.at(-1) ?? null;
  const trend = weeklyTrend(daily, today);
  const goal = goalRes.data ? { ...goalRes.data, target_value: Number(goalRes.data.target_value), start_value: goalRes.data.start_value != null ? Number(goalRes.data.start_value) : null } : null;
  const projected = latest && goal ? projectedDate(latest.weight_kg, goal.target_value, trend, today) : null;
  const weightAt = (daysAgo: number) => daily.filter((p) => p.date <= addDays(today, -daysAgo)).at(-1)?.weight_kg ?? null;
  const w7 = weightAt(7);
  const w30 = weightAt(30);

  // Chart: last 90 days, smoothed trend as the line.
  const chartFrom = addDays(today, -89);
  const smooth = new Map(smoothed(daily).map((p) => [p.date, p.weight_kg]));
  const raw = new Map(daily.map((p) => [p.date, p.weight_kg]));
  const chartDates = dateRange(daily.find((p) => p.date >= chartFrom)?.date ?? today, today);
  const chart = chartDates.map((date) => ({ date, value: raw.has(date) ? smooth.get(date)! : null }));

  let progress: number | null = null;
  if (goal && latest && goal.start_value != null && goal.start_value !== goal.target_value) {
    progress = Math.max(0, Math.min(1, (goal.start_value - latest.weight_kg) / (goal.start_value - goal.target_value)));
  }
  const bmi = latest && profile.height_cm ? latest.weight_kg / (Number(profile.height_cm) / 100) ** 2 : null;

  return (
    <Split
      aside={
        <>
          <Card title="Цель" action={goal ? <ClearGoalButton /> : undefined}>
            {goal && latest && (
              <div className="mb-4 space-y-2">
                <p className="text-[15px]">
                  {kg(goal.target_value)}
                  {goal.target_date && <> к {formatDayRu(goal.target_date)}</>}
                  <span className="text-ink-2"> · осталось {kg(Math.abs(latest.weight_kg - goal.target_value))}</span>
                </p>
                {progress != null && (
                  <div className="h-2 overflow-hidden rounded-full bg-white/[0.07]" role="img" aria-label={`Пройдено ${Math.round(progress * 100)}% пути к цели`}>
                    <div className="h-full rounded-full bg-[linear-gradient(90deg,var(--m-weight),var(--accent))]" style={{ width: `${Math.max(2, progress * 100)}%` }} />
                  </div>
                )}
                <p className="text-sm text-ink-2">
                  {goal.rate_per_week != null && <>Нужный темп {signed(goal.rate_per_week)} кг в неделю. </>}
                  {projected ? <>При текущем темпе вы достигнете цели примерно {formatDayRu(projected)}.</> : trend != null ? <>Текущий темп пока не ведёт к цели.</> : <>Прогноз появится после 4 записей за неделю или больше.</>}
                </p>
              </div>
            )}
            <GoalForm current={goal ? { target: goal.target_value, target_date: goal.target_date } : null} />
            <p className="mt-2 text-xs text-ink-2">Claude учитывает цель в утреннем совете: калории и белок на день.</p>
          </Card>
          {points.length > 0 && (
            <Card title="Записи">
              <ul className="divide-y divide-line lg:max-h-[560px] lg:overflow-y-auto lg:pr-1">
                {[...points].reverse().slice(0, 30).map((p) => (
                  <li key={p.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                    <span className="tabular">{shortDateRu(p.date)}</span>
                    <span className="flex-1 font-medium">
                      {kg(p.weight_kg, 2)}
                      {p.body_fat_pct != null && <span className="ml-2 font-normal text-ink-2">жир {String(p.body_fat_pct).replace(".", ",")}%</span>}
                      {p.waist_cm != null && <span className="ml-2 font-normal text-ink-2">талия {p.waist_cm} см</span>}
                      {p.source !== "manual" && (
                        <span className="ml-2 font-normal text-ink-2">{p.source === "apple_health" ? "Apple" : p.source === "health_connect" ? "Android" : p.source === "xiaomi" ? "Xiaomi" : "Garmin"}</span>
                      )}
                    </span>
                    {p.source === "manual" ? <DeleteWeightButton id={p.id} /> : <span className="size-9" />}
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </>
      }
    >
      <Card title="Записать вес">
        <WeightForm today={today} />
      </Card>

      {latest && (
        <Card title="Динамика">
          <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Stat label="Сейчас" value={kg(latest.weight_kg)} hint={formatDayRu(latest.date)} />
            <Stat label="За 7 дней" value={w7 != null ? `${signed(latest.weight_kg - w7)} кг` : "—"} />
            <Stat label="За 30 дней" value={w30 != null ? `${signed(latest.weight_kg - w30)} кг` : "—"} />
            <Stat label="Темп за 4 недели" value={trend != null ? `${signed(trend)} кг в неделю` : "—"} hint={bmi ? `ИМТ ${round(bmi, 1).toString().replace(".", ",")}` : undefined} />
          </div>
          {chart.filter((c) => c.value != null).length >= 2 ? (
            <>
              <LineBandChart
                color={METRIC_COLORS.weight}
                data={chart}
                kind="decimal"
                unit="кг"
                label="Вес, сглаженный тренд"
                reference={goal?.target_value ?? null}
                referenceLabel={goal ? `цель ${kg(goal.target_value)}` : undefined}
              />
              <p className="mt-2 text-xs text-ink-2">Линия сглажена: дневные колебания воды до 1–2 кг на ней не видны.</p>
            </>
          ) : (
            <p className="text-sm text-ink-2">График появится после второй записи.</p>
          )}
        </Card>
      )}

      {composition.length > 0 && (
        <CompositionCard
          points={composition}
          today={today}
          sex={profile.sex ?? null}
          age={age}
          heightCm={profile.height_cm != null ? Number(profile.height_cm) : null}
          goalKg={goal?.target_value ?? null}
        />
      )}

      <div id="waist" className="scroll-mt-6">
        <WaistCard points={waist} today={today} sex={profile.sex ?? null} heightCm={profile.height_cm != null ? Number(profile.height_cm) : null} />
      </div>

      <Card title="Фото «до и после»" action={<span className="pt-0.5 text-xs text-ink-3">видите только вы</span>}>
        <ProgressPhotos photos={photos} today={today} />
      </Card>

    </Split>
  );
}
