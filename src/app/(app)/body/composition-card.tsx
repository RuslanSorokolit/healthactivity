import Link from "next/link";
import type { ReactNode } from "react";
import clsx from "clsx";
import { Card } from "@/components/ui";
import { LineBandChart } from "@/components/charts";
import { METRIC_COLORS } from "@/lib/metric-colors";
import { addDays, dateRange, formatDayRu } from "@/lib/utils/dates";
import { round } from "@/lib/utils/num";
import {
  compositionChange,
  fatGauge,
  fatRange,
  healthyWeightRange,
  healthyWeightText,
  muscleGauge,
  proteinGauge,
  visceralGauge,
  waterGauge,
  type CompositionPoint,
  type Gauge,
  type HealthyWeight,
  type Tone,
} from "@/lib/body/composition";

const fmt = (v: number | null | undefined, digits = 1) => (v == null ? "—" : round(v, digits).toString().replace(".", ","));
const signed = (v: number, digits = 1) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(round(v, digits)).toString().replace(".", ",")}`;

const SOURCE_LABEL: Record<string, string> = { xiaomi: "весы Xiaomi", garmin: "Garmin", apple_health: "Apple Здоровье", health_connect: "Android", manual: "вручную" };

/** Bar colors: green is the norm, yellow a bit off, red far off, gray nothing to fix. */
const TONE_BG: Record<Tone, string> = { good: "var(--good)", warn: "var(--warning)", bad: "var(--critical)", neutral: "var(--ink-3)" };
const TONE_TEXT: Record<Tone, string> = { good: "text-good-ink", warn: "text-warning", bad: "text-critical-ink", neutral: "text-ink-2" };

const pos = (v: number, min: number, max: number) => Math.min(100, Math.max(0, ((v - min) / (max - min)) * 100));

/** A label that sits over a point of a bar without spilling out of the card at the ends. */
function Pin({ at, className, children }: { at: number; className?: string; children: ReactNode }) {
  const shift = at < 15 ? "translate-x-0" : at > 85 ? "-translate-x-full" : "-translate-x-1/2";
  return (
    <span className={clsx("absolute whitespace-nowrap", shift, className)} style={{ left: `${at}%` }}>
      {children}
    </span>
  );
}

/** Thin bar split into the norm zones, the zone of the reading lit up, a white dot for the reading. */
function RangeBar({ g, label }: { g: Gauge; label: string }) {
  const at = pos(g.at, g.min, g.max);
  return (
    <div className="relative mt-2.5 h-3" role="img" aria-label={`${label}: ${g.status}, ${g.norm}`}>
      <div className="absolute inset-x-0 top-1/2 h-1.5 -translate-y-1/2 overflow-hidden rounded-full">
        {g.bands.map((b) => {
          const left = pos(b.from, g.min, g.max);
          const width = pos(b.to, g.min, g.max) - left;
          // The reading's zone glows in its color; of the rest only the norm stays (dim green).
          const lit = g.at >= b.from && g.at <= b.to;
          const bg = lit ? TONE_BG[b.tone] : b.tone === "good" ? "rgba(61, 220, 151, 0.3)" : "rgba(255, 255, 255, 0.1)";
          return <span key={b.from} className="absolute inset-y-0" style={{ left: `calc(${left}% + 1px)`, width: `calc(${width}% - 2px)`, background: bg }} />;
        })}
      </div>
      <span
        aria-hidden
        className="absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow-[0_0_0_2.5px_var(--surface-2),0_1px_6px_rgba(0,0,0,0.5)]"
        style={{ left: `${at}%` }}
      />
    </div>
  );
}

function Tile({ label, value, unit, extra, gauge, note }: { label: string; value: string; unit?: string; extra?: string; gauge?: Gauge | null; note?: string }) {
  return (
    <div className="min-w-0 rounded-2xl border border-line bg-surface-2 px-3.5 py-3">
      <div className="text-xs font-medium leading-snug text-ink-2">{label}</div>
      <div className="tabular mt-1 flex flex-wrap items-baseline gap-x-1.5 text-xl font-bold leading-tight tracking-tight">
        <span>
          {value}
          {unit && <span className="ml-1 text-sm font-medium text-ink-2">{unit}</span>}
        </span>
        {extra && <span className="text-xs font-medium text-ink-3">{extra}</span>}
      </div>
      {gauge ? (
        <>
          <RangeBar g={gauge} label={label} />
          <div className={clsx("mt-1.5 text-xs font-medium leading-snug", TONE_TEXT[gauge.tone])}>{gauge.status}</div>
          <div className="text-xs leading-snug text-ink-3">{gauge.norm}</div>
        </>
      ) : (
        note && <div className="mt-1 text-xs leading-snug text-ink-3">{note}</div>
      )}
    </div>
  );
}

/** «Здоровый вес для вас»: the range from the person's own muscle, today's weight and the goal on one bar. */
function HealthyWeightBlock({ h, weightKg, text, goalKg }: { h: HealthyWeight; weightKg: number; text: ReturnType<typeof healthyWeightText>; goalKg: number | null }) {
  const marks = [h.lo, h.hi, weightKg, ...(goalKg ? [goalKg] : [])];
  const min = Math.floor(Math.min(...marks) - 4);
  const max = Math.ceil(Math.max(...marks) + 4);
  const now = pos(weightKg, min, max);
  const goal = goalKg ? pos(goalKg, min, max) : null;
  return (
    <div className="mb-3 rounded-2xl border border-line bg-surface-2 px-4 py-3.5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <div className="text-xs font-medium text-ink-2">Здоровый вес для вас</div>
        <div className="text-xs text-ink-3">
          жир {h.fatLo}–{h.fatHi}%, мышцы как сейчас
        </div>
      </div>
      <div className="tabular mt-1 text-2xl font-bold tracking-tight text-good-ink">
        {h.lo}–{h.hi}
        <span className="ml-1 text-sm font-medium text-ink-2">кг</span>
      </div>

      <div className="relative mt-2 pt-5 pb-5" role="img" aria-label={`Здоровый вес ${h.lo}–${h.hi} кг, сейчас ${fmt(weightKg)} кг${goalKg ? `, цель ${fmt(goalKg)} кг` : ""}`}>
        <Pin at={now} className="top-0 text-xs font-semibold text-ink">
          сейчас {fmt(weightKg)}
        </Pin>
        <div className="relative h-2 rounded-full bg-white/[0.07]">
          <span className="absolute inset-y-0 rounded-full bg-good/85" style={{ left: `${pos(h.lo, min, max)}%`, width: `${pos(h.hi, min, max) - pos(h.lo, min, max)}%` }} />
          {goal != null && <span aria-hidden className="absolute -top-1 h-4 w-0.5 -translate-x-1/2 rounded-full bg-white/70" style={{ left: `${goal}%` }} />}
          <span
            aria-hidden
            className="absolute top-1/2 size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow-[0_0_0_3px_var(--surface-2),0_1px_6px_rgba(0,0,0,0.5)]"
            style={{ left: `${now}%` }}
          />
        </div>
        {goal != null && (
          <Pin at={goal} className="bottom-0 text-xs text-ink-2">
            цель {fmt(goalKg)}
          </Pin>
        )}
      </div>

      <p className="text-sm leading-snug">
        <span className={TONE_TEXT[text.nowTone]}>{text.now}</span>
        {text.goal && <span className="text-ink-2"> {text.goal}</span>}
      </p>
      {text.scale && <p className="mt-1 text-xs leading-snug text-ink-2">{text.scale}</p>}
    </div>
  );
}

export function CompositionCard({
  points,
  today,
  sex,
  age,
  heightCm,
  goalKg,
}: {
  points: CompositionPoint[];
  today: string;
  sex: string | null;
  age: number | null;
  heightCm: number | null;
  goalKg: number | null;
}) {
  const latest = points.at(-1);
  if (!latest) return null;
  const change = compositionChange(points, today, 30);
  const fatKg = latest.body_fat_pct != null ? (latest.weight_kg * latest.body_fat_pct) / 100 : null;
  const range = fatRange(sex, age);
  const healthy = healthyWeightRange(latest.weight_kg, latest.body_fat_pct, sex, age);
  const healthyText = healthy && latest.body_fat_pct != null ? healthyWeightText(healthy, latest.weight_kg, latest.body_fat_pct, sex, age, goalKg, latest.ideal_weight_kg ?? null) : null;
  const muscle = muscleGauge(latest.weight_kg, latest.body_fat_pct, heightCm, sex);

  // Fat % for the last 90 days (last reading of each day), with the healthy range as the band.
  const chartFrom = addDays(today, -89);
  const byDay = new Map<string, number>();
  for (const p of points) if (p.date >= chartFrom && p.body_fat_pct != null) byDay.set(p.date, p.body_fat_pct);
  const firstDay = [...byDay.keys()].sort()[0];
  const chart = firstDay ? dateRange(firstDay, today).map((date) => ({ date, value: byDay.get(date) ?? null })) : [];

  const changeLine =
    change && (change.fat_kg != null || change.muscle_kg != null)
      ? [
          `вес ${signed(change.weight_kg ?? 0)} кг`,
          change.fat_kg != null ? `жир ${signed(change.fat_kg)} кг` : null,
          change.muscle_kg != null ? `мышцы ${signed(change.muscle_kg)} кг` : null,
        ]
          .filter(Boolean)
          .join(", ")
      : null;

  const minor = [
    latest.bone_mass_kg != null ? `Кости ${fmt(latest.bone_mass_kg)} кг` : null,
    latest.metabolic_age != null ? `Возраст по весам ${fmt(latest.metabolic_age, 0)}${age != null ? `, по паспорту ${age}` : ""}` : null,
  ].filter(Boolean);

  return (
    <Card title="Состав тела" action={<span className="pt-0.5 text-xs text-ink-3">{SOURCE_LABEL[latest.source] ?? latest.source}</span>}>
      <p className="mb-3 text-sm text-ink-2">
        Последнее взвешивание: {formatDayRu(latest.date)}
        {changeLine && <> · за 30 дней: {changeLine}</>}
      </p>

      {healthy && healthyText && <HealthyWeightBlock h={healthy} weightKg={latest.weight_kg} text={healthyText} goalKg={goalKg} />}
      {!range && (
        <p className="mb-3 text-sm text-ink-2">
          <Link href="/settings" className="font-medium text-accent-ink">
            Укажите пол и год рождения
          </Link>
          , и здесь появятся нормы и здоровый вес для вас.
        </p>
      )}

      <div className="mb-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
        <Tile label="Жир" value={fmt(latest.body_fat_pct)} unit="%" extra={fatKg != null ? `${fmt(fatKg)} кг` : undefined} gauge={fatGauge(latest.body_fat_pct, sex, age)} />
        {latest.visceral_fat != null && <Tile label="Висцеральный жир" value={fmt(latest.visceral_fat, 0)} gauge={visceralGauge(latest.visceral_fat)} />}
        {latest.muscle_mass_kg != null && (
          <Tile
            label="Мышцы"
            value={fmt(latest.muscle_mass_kg)}
            unit="кг"
            gauge={muscle}
            note={latest.skeletal_muscle_kg != null ? `скелетные ${fmt(latest.skeletal_muscle_kg)} кг` : undefined}
          />
        )}
        {latest.body_water_pct != null && <Tile label="Вода" value={fmt(latest.body_water_pct)} unit="%" gauge={waterGauge(latest.body_water_pct, sex)} />}
        {latest.protein_pct != null && <Tile label="Белок" value={fmt(latest.protein_pct)} unit="%" gauge={proteinGauge(latest.protein_pct)} />}
        {latest.bmr_kcal != null && <Tile label="Обмен веществ" value={fmt(latest.bmr_kcal, 0)} unit="ккал" note="столько тело тратит за сутки в покое" />}
      </div>
      {minor.length > 0 && <p className="mb-3 px-1 text-xs text-ink-2">{minor.join(" · ")}</p>}

      {chart.filter((c) => c.value != null).length >= 2 && (
        <LineBandChart
          color={METRIC_COLORS.weight}
          data={chart}
          kind="decimal"
          unit="%"
          label="Процент жира"
          reference={range?.[1] ?? null}
          referenceLabel={range ? `верх нормы ${range[1]}%` : undefined}
          minSpan={4}
        />
      )}

      <details className="group mt-3 text-sm text-ink-2">
        <summary className="cursor-pointer font-medium text-accent-ink">Что значат эти цифры</summary>
        <div className="mt-2 space-y-2 leading-snug">
          <p>
            <b className="text-ink">Полоса под числом.</b> Зелёная часть — норма, белая точка — это вы. Цвет подписи: зелёный — в норме, жёлтый — чуть выше или ниже
            нормы, красный — намного выше.
          </p>
          {healthy && (
            <p>
              <b className="text-ink">Здоровый вес</b> — столько вы будете весить, если мышцы останутся как сейчас, а жира станет {healthy.fatLo}–{healthy.fatHi}%. Обычная
              формула по росту (индекс массы тела) не видит мышц и для крепких людей занижает вес.
            </p>
          )}
          <p>
            <b className="text-ink">Висцеральный жир</b> — жир вокруг внутренних органов, самый вредный для сердца и обмена веществ. Хорошо уходит от ходьбы и кардио, если
            меньше сахара и алкоголя.
          </p>
          <p>
            <b className="text-ink">Мышцы</b> — всё, что не жир и не кости, вместе с водой в мышцах. Сравниваем со взрослыми вашего пола с учётом роста (большое исследование
            NHANES, США).
          </p>
          <p>
            <b className="text-ink">Белок</b> — доля белка в весе тела. Когда жира много, эта доля падает сама. Растёт вместе с мышцами.
          </p>
          <p>
            <b className="text-ink">Обмен веществ и возраст по весам</b> — оценки самих весов. Калории на день приложение считает в разделе «План», а свой{" "}
            <Link href="/age" className="font-medium text-accent-ink">
              возраст тела
            </Link>{" "}
            учитывает ещё пульс, выносливость, сон и шаги.
          </p>
          <p>
            <b className="text-ink">Точность.</b> Весы считают состав по электрическому сопротивлению тела: одно взвешивание может ошибаться на 3–5% жира. Взвешивайтесь утром,
            до еды и после туалета, и смотрите на тренд. Claude учитывает, что уходит при похудении: жир или мышцы.
          </p>
        </div>
      </details>
    </Card>
  );
}
