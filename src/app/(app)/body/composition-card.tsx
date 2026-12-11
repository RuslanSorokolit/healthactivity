import { Card, Stat } from "@/components/ui";
import { LineBandChart } from "@/components/charts";
import { METRIC_COLORS } from "@/lib/metric-colors";
import { addDays, dateRange, formatDayRu } from "@/lib/utils/dates";
import { round } from "@/lib/utils/num";
import {
  ZONE_LABEL,
  compositionChange,
  fatRange,
  fatZone,
  visceralZone,
  waterZone,
  type CompositionPoint,
  type Zone,
} from "@/lib/body/composition";

const fmt = (v: number | null | undefined, digits = 1) => (v == null ? "—" : round(v, digits).toString().replace(".", ","));
const signed = (v: number, digits = 1) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(round(v, digits)).toString().replace(".", ",")}`;

function zoneHint(z: Zone | null, extra?: string) {
  if (!z && !extra) return undefined;
  const color = z === "normal" ? "text-good-ink" : z === "high" || z === "very_high" || z === "low" ? "text-warning" : "";
  return (
    <>
      {z && <span className={color}>{ZONE_LABEL[z]}</span>}
      {z && extra ? " · " : ""}
      {extra}
    </>
  );
}

const SOURCE_LABEL: Record<string, string> = { xiaomi: "весы Xiaomi", garmin: "Garmin", apple_health: "Apple Здоровье", health_connect: "Android", manual: "вручную" };

export function CompositionCard({ points, today, sex, age }: { points: CompositionPoint[]; today: string; sex: string | null; age: number | null }) {
  const latest = points.at(-1);
  if (!latest) return null;
  const change = compositionChange(points, today, 30);
  const fatKg = latest.body_fat_pct != null ? (latest.weight_kg * latest.body_fat_pct) / 100 : null;
  const range = fatRange(sex, age);

  // Fat % for the last 90 days (last reading of each day), with the healthy range as the band.
  const chartFrom = addDays(today, -89);
  const byDay = new Map<string, number>();
  for (const p of points) if (p.date >= chartFrom && p.body_fat_pct != null) byDay.set(p.date, p.body_fat_pct);
  const firstDay = [...byDay.keys()].sort()[0];
  const chart = firstDay
    ? dateRange(firstDay, today).map((date) => ({ date, value: byDay.get(date) ?? null, low: range?.[0] ?? null, high: range?.[1] ?? null }))
    : [];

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

  return (
    <Card title="Состав тела" action={<span className="pt-0.5 text-xs text-ink-3">{SOURCE_LABEL[latest.source] ?? latest.source}</span>}>
      <p className="mb-3 text-sm text-ink-2">
        Последнее взвешивание: {formatDayRu(latest.date)}
        {changeLine && <> · за 30 дней: {changeLine}</>}
      </p>
      <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat label="Жир" value={fmt(latest.body_fat_pct)} unit="%" color={METRIC_COLORS.weight} hint={zoneHint(fatZone(latest.body_fat_pct, sex, age), fatKg != null ? `${fmt(fatKg)} кг` : undefined)} />
        <Stat label="Мышцы" value={fmt(latest.muscle_mass_kg)} unit="кг" color={METRIC_COLORS.train} hint={latest.skeletal_muscle_kg != null ? `скелетные ${fmt(latest.skeletal_muscle_kg)} кг` : undefined} />
        <Stat label="Висцеральный жир" value={fmt(latest.visceral_fat, 0)} color={METRIC_COLORS.heart} hint={zoneHint(visceralZone(latest.visceral_fat), "норма до 9")} />
        <Stat label="Вода" value={fmt(latest.body_water_pct)} unit="%" color={METRIC_COLORS.hrv} hint={zoneHint(waterZone(latest.body_water_pct, sex))} />
        {latest.protein_pct != null && <Stat label="Белок" value={fmt(latest.protein_pct)} unit="%" color={METRIC_COLORS.food} hint="норма 16–20%" />}
        {latest.bone_mass_kg != null && <Stat label="Кости" value={fmt(latest.bone_mass_kg)} unit="кг" color={METRIC_COLORS.sleep} />}
        {latest.bmr_kcal != null && <Stat label="Обмен веществ" value={fmt(latest.bmr_kcal, 0)} unit="ккал" color={METRIC_COLORS.battery} hint="в покое, оценка весов" />}
        {latest.metabolic_age != null && (
          <Stat label="Возраст по весам" value={fmt(latest.metabolic_age, 0)} color={METRIC_COLORS.focus} hint={age != null ? `паспорт ${age}` : undefined} />
        )}
      </div>
      {chart.filter((c) => c.value != null).length >= 2 && (
        <LineBandChart
          color={METRIC_COLORS.weight}
          data={chart}
          kind="decimal"
          unit="%"
          label="Процент жира"
          bandLabel={range ? `норма ${range[0]}–${range[1]}%` : "норма"}
          minSpan={4}
        />
      )}
      <p className="mt-2 text-xs text-ink-2">
        Весы считают состав по электрическому сопротивлению тела: одно взвешивание может ошибаться на 3–5% жира (вода, еда, время дня). Смотрите на тренд и взвешивайтесь
        утром, до еды и после туалета. Claude учитывает, что уходит при похудении: жир или мышцы.
      </p>
    </Card>
  );
}
