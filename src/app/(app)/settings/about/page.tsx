import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ChevronLeft } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { PageHeader, PageSkeleton } from "@/components/ui";
import { addDays } from "@/lib/utils/dates";
import { healthOf, isActivityLevel, isDevice, isTrainingFreq, profileGoals } from "@/lib/profile/about";
import { timezoneOptions } from "@/lib/profile/timezones";
import { AboutForm, type AboutDefaults } from "./about-form";

export const metadata: Metadata = { title: "Анкета" };

export default function AboutPage({ searchParams }: PageProps<"/settings/about">) {
  return (
    <div className="lg:max-w-3xl">
      <Suspense fallback={<PageSkeleton />}>
        <About searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function About({ searchParams }: { searchParams: PageProps<"/settings/about">["searchParams"] }) {
  const { supabase, userId, profile, today } = await requireUser();
  const welcome = (await searchParams).welcome === "1";
  const [weightRes, goalRes, cycleRes] = await Promise.all([
    supabase.from("body_measurements").select("weight_kg").eq("user_id", userId).not("weight_kg", "is", null).order("measured_at", { ascending: false }).limit(1).maybeSingle(),
    supabase.from("goals").select("target_value").eq("user_id", userId).eq("kind", "weight").eq("active", true).maybeSingle(),
    supabase.from("cycle_settings").select("enabled, cycle_len, period_len, hormonal").eq("user_id", userId).maybeSingle(),
  ]);
  const p = profile;
  const cycle = cycleRes.data;
  const defaults: AboutDefaults = {
    display_name: p.display_name,
    sex: p.sex === "male" || p.sex === "female" ? p.sex : null,
    birth_year: p.birth_year ?? null,
    height_cm: p.height_cm != null ? Number(p.height_cm) : null,
    weight_kg: weightRes.data?.weight_kg != null ? Number(weightRes.data.weight_kg) : null,
    goals: profileGoals(p),
    target_weight_kg: goalRes.data ? Number(goalRes.data.target_value) : null,
    activity_level: isActivityLevel(p.activity_level) ? p.activity_level : null,
    training_freq: isTrainingFreq(p.training_freq) ? p.training_freq : null,
    device: isDevice(p.device) ? p.device : null,
    timezone: p.timezone,
    cycle_len: cycle?.cycle_len != null ? Number(cycle.cycle_len) : null,
    period_len: cycle?.period_len != null ? Number(cycle.period_len) : null,
    contraception: cycle ? (cycle.hormonal ? "hormonal" : "none") : null,
    cycle_off: cycle ? cycle.enabled === false : false,
    health: healthOf(p.health),
  };
  return (
    <>
      {!welcome && (
        <Link href="/settings" className="mb-2 inline-flex items-center gap-1 text-sm text-accent-ink">
          <ChevronLeft aria-hidden className="size-4" />
          Настройки
        </Link>
      )}
      <PageHeader
        title={welcome ? `Расскажите о себе, ${p.display_name}` : "Анкета"}
        subtitle="Около минуты. По ответам приложение считает калории, пульсовые зоны и подбирает советы. Любой вопрос можно пропустить, всё меняется потом в Настройках."
      />
      <AboutForm
        defaults={defaults}
        welcome={welcome}
        // A new account still has the default zone: suggest the one the phone is in.
        detectTimezone={!p.onboarded_at}
        timezones={timezoneOptions([p.timezone])}
        today={today}
        minPeriodStart={addDays(today, -120)}
      />
    </>
  );
}
