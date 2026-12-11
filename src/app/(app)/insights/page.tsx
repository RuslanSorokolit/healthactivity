import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ArrowDownRight, ArrowUpRight, Minus } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { loadDays } from "@/lib/data/days";
import { loadLearned } from "@/lib/learning/context";
import { MIN_LEARN_DAYS } from "@/lib/learning/patterns";
import type { PreferenceArea } from "@/lib/learning/preferences";
import type { Targets } from "@/lib/learning/targets";
import type { WeekNumbers } from "@/lib/learning/week-numbers";
import { addDays, formatDayRu, formatMinutes, plural, weekStart } from "@/lib/utils/dates";
import { fmt } from "@/lib/utils/num";
import { Card, PageHeader, PageSkeleton, Split } from "@/components/ui";
import { AdviceFeedback } from "@/components/feedback";
import { InsightActions } from "../plan/plan-client";
import { litres } from "@/lib/water/rules";

export const metadata: Metadata = { title: "Итоги" };

export default function InsightsPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Insights />
    </Suspense>
  );
}

interface WeeklyContent {
  headline?: string;
  summary?: string;
  wins?: string[];
  observations?: string[];
  changes?: string[];
  focus?: string[];
  numbers?: WeekNumbers;
  adherence?: { planned: number; done: number; partial: number } | null;
}

const AREA_EMOJI: Record<PreferenceArea, string> = {
  training: "🏃",
  nutrition: "🍽️",
  sleep: "😴",
  focus: "🧠",
  tasks: "✅",
  alcohol: "🍷",
  general: "💡",
};

async function Insights() {
  const { supabase, userId, today } = await requireUser();
  const [weeklyRes, insightsRes, learnRes, days] = await Promise.all([
    supabase.from("recommendations").select("date, content").eq("user_id", userId).eq("kind", "weekly").order("date", { ascending: false }).limit(1).maybeSingle(),
    supabase.from("insights").select("id, title, body, vote").eq("user_id", userId).eq("status", "active").order("strength", { ascending: false }).limit(8),
    supabase.from("learning").select("week_of, stats, targets").eq("user_id", userId).maybeSingle(),
    loadDays(supabase, userId, addDays(today, -21), today),
  ]);
  const learned = await loadLearned(supabase, userId, today, days);
  const weekly = weeklyRes.data;
  const w = (weekly?.content ?? null) as WeeklyContent | null;
  const { data: fbRow } = weekly
    ? await supabase.from("advice_feedback").select("vote, reason").eq("user_id", userId).eq("section", "weekly").eq("date", weekly.date).maybeSingle()
    : { data: null };
  const targets = (learnRes.data?.targets ?? {}) as Targets;
  const dataDays = Number((learnRes.data?.stats as { data_days?: number } | null)?.data_days ?? 0);
  const nextMonday = addDays(weekStart(today), 7);
  const history = (targets.history ?? []).slice(-4).reverse();

  return (
    <div className="space-y-4 lg:space-y-5">
      <PageHeader title="Итоги" subtitle="Как прошла неделя и чему приложение научилось у вас" />

      <Split
        aside={
          <>
            <Card title="Как советы подстроились под вас">
              {learned.preferences.length > 0 ? (
                <ul className="space-y-2.5 text-sm">
                  {learned.preferences.map((p) => (
                    <li key={p.key} className="flex gap-2.5">
                      <span aria-hidden className="text-base leading-5">
                        {AREA_EMOJI[p.area]}
                      </span>
                      <span>{p.text}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-ink-2">
                  Пока нечего подстраивать. Отмечайте 👍 или 👎 под частями совета на «Сегодня» и выбирайте причину: уже через пару оценок советы изменятся.
                </p>
              )}
              <p className="mt-3 border-t border-line pt-3 text-xs text-ink-3">
                За 4 недели: 👍 {learned.feedback.up} · 👎 {learned.feedback.down}
                {learned.tasks.days > 0 && learned.tasks.rate != null && <> · задач выполнено {Math.round(learned.tasks.rate * 100)}%</>}. Claude читает это каждое утро.
              </p>
            </Card>

            <Card title="Ваши цели">
              <ul className="space-y-3 text-sm">
                <li>
                  <p className="font-semibold">👣 Шаги: {targets.steps?.value != null ? `${fmt(targets.steps.value)} в день` : "цель появится после первой недели с часами"}</p>
                  <p className="mt-0.5 text-ink-2">{targets.steps?.note ?? targets.steps?.reason ?? "Каждый понедельник цель подстраивается под то, сколько вы реально проходите."}</p>
                </li>
                {targets.kcal && (
                  <li>
                    <p className="font-semibold">🍽️ Калории: {fmt(targets.kcal.value)} ккал</p>
                    <p className="mt-0.5 text-ink-2">{targets.kcal.reason}</p>
                  </li>
                )}
              </ul>
              {history.length > 0 && (
                <div className="mt-3 border-t border-line pt-3">
                  <p className="text-xs font-medium uppercase tracking-wide text-ink-2">Что менялось</p>
                  <ul className="mt-1.5 space-y-1.5 text-sm">
                    {history.map((h, i) => (
                      <li key={i} className="flex gap-2">
                        <span className="tabular w-14 shrink-0 text-ink-3">{formatDayRu(h.date)}</span>
                        <span className="text-ink-2">{h.reason}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </Card>
          </>
        }
      >
        {w && weekly ? (
          <Card title={`Неделя ${formatDayRu(addDays(weekly.date, -7))} – ${formatDayRu(addDays(weekly.date, -1))}`}>
            {w.headline && <p className="text-[19px] font-bold leading-snug tracking-tight">{w.headline}</p>}
            {w.summary && <p className="mt-1.5 text-[15px] leading-relaxed text-ink-2">{w.summary}</p>}
            {w.numbers && <NumbersGrid n={w.numbers} />}
            {w.numbers?.work?.week_goal && (
              <p className="mt-3 rounded-xl bg-surface-2 px-3 py-2 text-sm">
                <span aria-hidden>{w.numbers.work.week_goal.status === "done" ? "✅" : w.numbers.work.week_goal.status === "partly" ? "🌓" : "🗓"} </span>
                Цель недели: <span className="font-semibold">{w.numbers.work.week_goal.text}</span>
                <span className="text-ink-2">
                  {" "}
                  — {w.numbers.work.week_goal.status === "done" ? "сделано" : w.numbers.work.week_goal.status === "partly" ? "частично" : w.numbers.work.week_goal.status === "not" ? "не получилось" : "без отметки"}
                </span>
              </p>
            )}
            {w.adherence?.planned ? (
              <p className="mt-3 text-sm text-ink-2">
                Тренировки по плану: {w.adherence.done} из {w.adherence.planned}
              </p>
            ) : null}
            <ListBlock title="Получилось" items={w.wins} mark="✓" />
            <ListBlock title="Что видно по данным" items={w.observations} mark="•" />
            <ListBlock title="Что изменено в плане" items={w.changes} mark="↻" />
            <ListBlock title="Фокус на эту неделю" items={w.focus} mark="→" />
            <AdviceFeedback date={weekly.date} section="weekly" initial={fbRow ?? null} label="Итоги точные?" className="mt-4" />
          </Card>
        ) : (
          <Card title="Итоги недели">
            <p className="text-[15px] leading-relaxed">
              Первые итоги появятся в понедельник, {formatDayRu(nextMonday)}, утром после синхронизации часов.
            </p>
            <p className="mt-2 text-sm text-ink-2">
              Каждую неделю приложение сравнивает её с предыдущей (сон, шаги, тренировки, готовность, HRV, пульс покоя, алкоголь, если вы его отмечаете, драйв и продуктивность по вашим отметкам), находит связи и даёт 2–3 конкретных фокуса на новую неделю. Если уведомления включены, придёт напоминание.
            </p>
          </Card>
        )}

        <Card title="Личные закономерности">
          {dataDays < MIN_LEARN_DAYS && (
            <div className="mb-4">
              <div className="flex items-center justify-between text-sm">
                <span>Изучаю ваши данные</span>
                <span className="tabular text-ink-2">
                  {dataDays} из {MIN_LEARN_DAYS} дней
                </span>
              </div>
              <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-white/[0.07]">
                <div className="h-full rounded-full bg-accent" style={{ width: `${Math.min(100, (dataDays / MIN_LEARN_DAYS) * 100)}%` }} />
              </div>
            </div>
          )}
          {(insightsRes.data ?? []).length > 0 ? (
            <ul className="space-y-3">
              {(insightsRes.data ?? []).map((i) => (
                <li key={i.id} className="rounded-xl bg-surface-2 p-3">
                  <p className="text-sm font-medium">{i.title}</p>
                  <p className="mt-0.5 text-sm text-ink-2">{i.body}</p>
                  <div className="mt-2">
                    <InsightActions id={i.id} vote={i.vote} />
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-ink-2">
              Закономерности появятся, когда накопится {MIN_LEARN_DAYS} {plural(MIN_LEARN_DAYS, ["день", "дня", "дней"])} данных: например, как поздний отбой, тренировка вечером или алкоголь влияют на ваш сон и готовность.
            </p>
          )}
          <p className="mt-3 text-xs text-ink-3">
            «Не про меня» убирает закономерность из советов. <Link href="/trends" className="text-accent-ink">Графики в «Трендах» →</Link>
          </p>
        </Card>
      </Split>
    </div>
  );
}

function NumbersGrid({ n }: { n: WeekNumbers }) {
  const rows: Array<{ label: string; now: string; prev: number | null; cur: number | null; better: "up" | "down" | null }> = [
    { label: "Сон", now: n.sleep_min.now != null ? formatMinutes(n.sleep_min.now) : "—", cur: n.sleep_min.now, prev: n.sleep_min.prev, better: "up" },
    { label: "Шаги", now: fmt(n.steps.now), cur: n.steps.now, prev: n.steps.prev, better: "up" },
    { label: "Тренировки", now: String(n.workouts.now), cur: n.workouts.now, prev: n.workouts.prev, better: "up" },
    { label: "Готовность", now: n.readiness.now != null ? String(n.readiness.now) : "—", cur: n.readiness.now, prev: n.readiness.prev, better: "up" },
    { label: "HRV", now: n.hrv.now != null ? `${n.hrv.now} мс` : "—", cur: n.hrv.now, prev: n.hrv.prev, better: "up" },
    { label: "Пульс покоя", now: n.resting_hr.now != null ? `${n.resting_hr.now}` : "—", cur: n.resting_hr.now, prev: n.resting_hr.prev, better: "down" },
  ];
  if (n.alcohol) rows.push({ label: "Алкоголь, порции", now: String(n.alcohol.now).replace(".", ","), cur: n.alcohol.now, prev: n.alcohol.prev, better: "down" });
  if (n.water?.now != null) rows.push({ label: "Вода в день", now: `${litres(n.water.now)} л`, cur: n.water.now, prev: n.water.prev, better: "up" });
  if (n.work?.productivity.now != null)
    rows.push({ label: "Продуктивность", now: `${fmt(n.work.productivity.now, 1)} из 5`, cur: n.work.productivity.now, prev: n.work.productivity.prev, better: "up" });
  if (n.work?.drive.now != null) rows.push({ label: "Драйв", now: `${fmt(n.work.drive.now, 1)} из 5`, cur: n.work.drive.now, prev: n.work.drive.prev, better: "up" });
  if (n.work && n.work.goals.set > 0)
    rows.push({ label: "Главное дело дня сделано", now: `${n.work.goals.done} из ${n.work.goals.set}`, cur: n.work.goals.done, prev: null, better: "up" });
  return (
    <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3">
      {rows
        .filter((r) => r.cur != null)
        .map((r) => {
          const diff = r.cur != null && r.prev != null ? r.cur - r.prev : null;
          const flat =
            diff == null || Math.abs(diff) < (r.label === "Шаги" ? 300 : r.label === "Сон" ? 10 : r.label === "Вода в день" ? 150 : r.label === "Продуктивность" || r.label === "Драйв" ? 0.3 : 1);
          const good = !flat && ((diff! > 0 && r.better === "up") || (diff! < 0 && r.better === "down"));
          const Icon = flat ? Minus : diff! > 0 ? ArrowUpRight : ArrowDownRight;
          return (
            <div key={r.label} className="rounded-xl bg-surface-2 p-3">
              <p className="text-xs text-ink-2">{r.label}</p>
              <p className="tabular mt-0.5 text-lg font-bold">{r.now}</p>
              {r.prev != null && (
                <p className={`mt-0.5 inline-flex items-center gap-0.5 text-xs ${flat ? "text-ink-3" : good ? "text-good-ink" : "text-warning"}`}>
                  <Icon aria-hidden className="size-3.5" />
                  было {r.label === "Сон" ? formatMinutes(r.prev) : r.label === "Шаги" ? fmt(r.prev) : r.label === "Вода в день" ? `${litres(r.prev)} л` : String(r.prev).replace(".", ",")}
                </p>
              )}
            </div>
          );
        })}
    </div>
  );
}

function ListBlock({ title, items, mark }: { title: string; items?: string[]; mark: string }) {
  if (!items?.length) return null;
  return (
    <div className="mt-4">
      <h3 className="text-xs font-medium uppercase tracking-wide text-ink-2">{title}</h3>
      <ul className="mt-1.5 space-y-1.5 text-sm">
        {items.map((t, i) => (
          <li key={i} className="flex gap-2">
            <span aria-hidden className="w-3 shrink-0 text-accent">
              {mark}
            </span>
            {t}
          </li>
        ))}
      </ul>
    </div>
  );
}
