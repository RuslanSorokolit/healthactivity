import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ChevronLeft } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { PLAN_COLUMNS, type PlanRow } from "@/lib/plan/load";
import { healthOf, isGoal } from "@/lib/profile/about";
import { PageHeader, PageSkeleton } from "@/components/ui";
import { PlanForm, type PlanDefaults } from "./plan-form";

export const metadata: Metadata = { title: "Новый план" };
// Saving the form starts Claude in the background of this request.
export const maxDuration = 300;

export default function NewPlanPage() {
  return (
    <div className="lg:max-w-3xl">
      <Link href="/plan" className="mb-2 inline-flex items-center gap-1 text-sm text-accent-ink">
        <ChevronLeft aria-hidden className="size-4" />
        План
      </Link>
      <PageHeader title="Ваша цель" subtitle="4 шага, около 2 минут. Чем точнее ответы, тем лучше план." />
      <Suspense fallback={<PageSkeleton />}>
        <Form />
      </Suspense>
    </div>
  );
}

async function Form() {
  const { supabase, userId, profile, today } = await requireUser();
  const [lastPlanRes, weightRes, goalRes] = await Promise.all([
    supabase.from("plans").select(PLAN_COLUMNS).eq("user_id", userId).in("status", ["active", "failed", "archived"]).order("created_at", { ascending: false }).limit(1).maybeSingle(),
    supabase.from("body_measurements").select("weight_kg").eq("user_id", userId).not("weight_kg", "is", null).order("measured_at", { ascending: false }).limit(1).maybeSingle(),
    supabase.from("goals").select("target_value, target_date").eq("user_id", userId).eq("kind", "weight").eq("active", true).maybeSingle(),
  ]);
  const last = lastPlanRes.data as PlanRow | null;
  const weight = weightRes.data?.weight_kg != null ? Number(weightRes.data.weight_kg) : null;
  const goal = goalRes.data;
  const health = healthOf(profile.health);
  const defaults: PlanDefaults = {
    ...(last?.params ?? {}),
    goal: last?.goal ?? (isGoal(profile.goal) ? profile.goal : "lose_weight"),
    sex: (profile.sex as "male" | "female" | null) ?? last?.params.sex,
    birth_year: profile.birth_year ?? last?.params.birth_year,
    height_cm: profile.height_cm != null ? Number(profile.height_cm) : last?.params.height_cm,
    weight_kg: weight ?? last?.params.weight_kg,
    target_weight_kg: goal ? Number(goal.target_value) : (last?.params.target_weight_kg ?? null),
    target_date: goal?.target_date && goal.target_date > today ? goal.target_date : null,
    // Settings → «Здоровье и особенности» is the current truth for injuries and food rules.
    limitations: health.limitations || last?.params.limitations,
    diets: health.diets.length ? health.diets : last?.params.diets,
  };
  return <PlanForm defaults={defaults} today={today} hasPlan={last?.status === "active"} />;
}
