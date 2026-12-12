import type { Metadata } from "next";
import { Suspense } from "react";
import { after } from "next/server";
import { Info } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { hasAiKey } from "@/lib/ai/client";
import { createAdminClient, hasAdminKey } from "@/lib/supabase/admin";
import { cardOf } from "@/lib/goals/card";
import { customNow, loadGoalData, loadGoals, saveLast, viewOf, type GoalRow } from "@/lib/goals/server";
import { GOAL_SOURCES, KIND_LABEL } from "@/lib/goals/texts";
import type { GoalDraft } from "@/lib/goals/draft";
import { Card, PageHeader, PageSkeleton, Split } from "@/components/ui";
import { GoalsClient } from "./goals-client";

export const metadata: Metadata = { title: "Цели" };

export default function GoalsPage({ searchParams }: PageProps<"/goals">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Goals searchParams={searchParams} />
    </Suspense>
  );
}

function draftOfRow(g: GoalRow): GoalDraft {
  return {
    kind: g.kind,
    title: g.title ?? KIND_LABEL[g.kind],
    target: g.target_value,
    deadline: g.target_date,
    unit: g.params.unit ?? null,
    lowerIsBetter: g.params.lower ?? null,
    wording: g.wording ?? "",
    suggested: false,
  };
}

async function Goals({ searchParams }: { searchParams: PageProps<"/goals">["searchParams"] }) {
  const { supabase, userId, profile, today } = await requireUser();
  const sp = await searchParams;
  const prefill = typeof sp.text === "string" ? sp.text.slice(0, 300) : "";
  const [goals, data] = await Promise.all([loadGoals(supabase, userId), loadGoalData(supabase, userId, profile, today)]);
  const views = goals.map((g) => viewOf(g, data));
  // Keep the copy that Today and the advice read in step with what the person sees.
  if (views.length && hasAdminKey()) after(() => saveLast(createAdminClient(), views, today).catch((err) => console.error("[goals] save", err)));

  const cards = views.map((v) =>
    cardOf({ id: v.goal.id, draft: draftOfRow(v.goal), a: v.a, data, status: v.status, planned: v.planned, share: v.share, lastResult: v.goal.kind === "custom" ? customNow(v.goal) : null }),
  );

  return (
    <div className="space-y-4 lg:space-y-5">
      <PageHeader eyebrow="Своими словами" title="Цели" subtitle="Напишите, чего хотите добиться. Приложение посчитает по вашим данным, реально ли это и к какому сроку" />
      <Split aside={<MethodCard />}>
        <GoalsClient cards={cards} prefill={prefill} ai={hasAiKey()} />
      </Split>
    </div>
  );
}

function MethodCard() {
  return (
    <Card title="Как считаем" eyebrow={<Info aria-hidden className="size-3.5" />}>
      <div className="space-y-2.5 text-sm leading-relaxed text-ink-2">
        <p>
          Claude только читает ваш текст: какой показатель, какое число и срок. <b className="text-ink">Реальность цели считает само приложение</b> по вашим данным и по
          скоростям из исследований, поэтому прогноз не выдуман и каждый раз одинаковый.
        </p>
        <ul className="space-y-1.5">
          <li>
            • <b className="text-good-ink">Реально</b> — получается спокойным темпом, как у обычного человека, который не бросает.
          </li>
          <li>
            • <b style={{ color: "var(--m-hrv)" }}>Амбициозно</b> — только по максимуму, без пропусков.
          </li>
          <li>
            • <b className="text-warning">Пока нереально</b> — не выходит даже по максимуму. Покажем, что реально и к какому сроку.
          </li>
          <li>
            • <b className="text-critical-ink">Не советуем</b> — сама цель вредна для здоровья.
          </li>
        </ul>
        <p>Прогноз пересчитывается каждый день по новым данным с часов и весов. Если идёте быстрее или медленнее плана, это будет видно на карточке.</p>
        <details className="group">
          <summary className="cursor-pointer font-medium text-accent-ink">Откуда цифры</summary>
          <ul className="mt-2 space-y-1.5 text-xs">
            {GOAL_SOURCES.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ul>
        </details>
      </div>
    </Card>
  );
}
