/**
 * What a goal card shows, as plain strings (serialisable: server pages and server actions
 * both build it, the client only renders). Pure.
 */
import { formatDayRu } from "../utils/dates";
import { FACTOR_LABEL } from "../body-age/texts";
import { KIND_INFO, assessGoal, vo2NeededFor, weightForFat, type Assessment, type GoalData, type GoalKind, type PaceStatus, type Verdict } from "./model";
import { KIND_EMOJI, KIND_LABEL, FACTOR_ACTION, VERDICT, actionsFor, inTime, paceText, perText, unsafeText, valueText, verdictText, yearsGain } from "./texts";
import type { GoalDraft } from "./draft";

export interface GoalCardModel {
  id: string | null;
  kind: GoalKind;
  emoji: string;
  label: string;
  title: string;
  wording: string | null;
  nowText: string;
  targetText: string;
  deadlineText: string | null;
  verdict: Verdict;
  verdictLabel: string;
  tone: (typeof VERDICT)[Verdict]["tone"];
  verdictText: string;
  milestones: Array<{ when: string; date: string; value: string }>;
  /** Body age: what each factor gives. */
  contributions: Array<{ label: string; action: string; years: string }>;
  actions: string[];
  paceText: string | null;
  share: number | null;
  /** Why the forecast is rough, or what data is missing. */
  note: string | null;
  suggested: boolean;
  /** For the edit form. */
  draft: GoalDraft;
  /** Custom goals: the latest marked result. */
  lastResult: string | null;
}

const MISSING: Partial<Record<GoalKind, string>> = {
  body_age: "Для возраста тела нужны пол, год рождения, рост, вес и хотя бы 2 ночи пульса покоя с часов.",
  body_fat: "Процент жира меряют умные весы. Их можно подключить в настройках, или вносите процент вручную на странице «Вес».",
  weight: "Запишите вес на странице «Вес», тогда появится прогноз.",
  vo2max: "Нужен пульс покоя с часов и вес, тогда появится оценка выносливости.",
  rhr: "Нужен пульс покоя с часов за несколько ночей.",
  steps: "Нужны шаги с часов хотя бы за 4 дня.",
  sleep: "Нужен сон с часов хотя бы за 4 ночи.",
  training: "Записывайте тренировки на часах, тогда приложение посчитает их в неделю.",
  alcohol: "Записывайте напитки в журнал алкоголя (раздел «Еда»), тогда появится прогресс.",
  water: "Записывайте воду в разделе «Еда», тогда появится прогресс.",
};

export function cardOf(o: {
  id: string | null;
  draft: GoalDraft;
  a: Assessment;
  data: GoalData;
  status?: PaceStatus;
  planned?: number | null;
  share?: number | null;
  lastResult?: number | null;
}): GoalCardModel {
  const { draft, a, data } = o;
  const kind = draft.kind;
  const unit = draft.unit;
  const today = data.today;
  const i = data.input;
  const v = (x: number | null) => valueText(kind, x, unit);

  let note: string | null = null;
  if (a.now == null && kind !== "custom" && kind !== "hrv") note = MISSING[kind] ?? null;
  else if (kind === "body_age" && data.bodyAge?.preliminary) note = "Возраст тела пока предварительный: данных с часов мало. Прогноз уточнится через 1–2 недели.";
  else if ((kind === "body_age" || kind === "vo2max") && !i.vo2) note = "VO2max пока оценён по формуле, часы его ещё не измеряли, поэтому прогноз приблизительный.";

  let text = a.verdict === "unsafe" && a.unsafe ? unsafeText(a.unsafe, { heightCm: i.heightCm, sex: i.sex, age: data.bodyAge?.chronological }) : "";
  if (!text) {
    const vo2Needed = kind === "body_age" && a.verdict === "unrealistic" && draft.target != null ? vo2NeededFor(data, draft.target) : null;
    text = verdictText(a, { today, deadline: draft.deadline, unit, vo2Needed, vo2Now: data.bodyAge?.vo2.value ?? null });
  }

  const milestones = a.verdict === "unsafe" || a.verdict === "done" ? [] : a.milestones.map((m) => ({ when: inTime(m.weeks), date: formatDayRu(m.date, { year: m.date.slice(0, 4) !== today.slice(0, 4) }), value: v(m.value) }));

  const contributions =
    kind === "body_age" && a.contributions
      ? a.contributions.slice(0, 5).map((c) => ({ label: FACTOR_LABEL[c.key], action: FACTOR_ACTION[c.key], years: yearsGain(c.years) }))
      : [];

  const actions =
    a.verdict === "done" || a.verdict === "unsafe"
      ? []
      : actionsFor(kind, {
          now: a.now,
          target: draft.target,
          weightKg: i.weightKg,
          vo2Measured: Boolean(i.vo2),
          weightForFat: kind === "body_fat" && i.weightKg && a.now != null && draft.target != null ? weightForFat(i.weightKg, a.now, draft.target) : null,
        });

  const lastResult = o.lastResult ?? null;
  return {
    id: o.id,
    kind,
    emoji: KIND_EMOJI[kind],
    label: KIND_LABEL[kind],
    title: draft.title,
    wording: draft.wording || null,
    nowText: kind === "custom" ? (lastResult != null ? v(lastResult) : "—") : `${v(a.now)}${a.now != null ? perText(kind) : ""}`,
    targetText: draft.target != null ? `${v(draft.target)}${perText(kind)}` : "—",
    deadlineText: draft.deadline ? formatDayRu(draft.deadline, { year: draft.deadline.slice(0, 4) !== today.slice(0, 4) }) : null,
    verdict: a.verdict,
    verdictLabel: VERDICT[a.verdict].label,
    tone: VERDICT[a.verdict].tone,
    verdictText: text,
    milestones,
    contributions,
    actions,
    paceText: o.status ? paceText(o.status, kind, o.planned ?? null, unit) : null,
    share: o.share ?? null,
    note,
    suggested: draft.suggested,
    draft,
    lastResult: lastResult != null ? v(lastResult) : null,
  };
}

/** A card for a goal that is not saved yet (after reading the text, or while editing). */
export function previewCard(draft: GoalDraft, data: GoalData): GoalCardModel {
  const a = assessGoal({ kind: draft.kind, target: draft.target, deadline: draft.deadline, lowerIsBetter: draft.lowerIsBetter }, data);
  return cardOf({ id: null, draft, a, data });
}

export const digitsOf = (kind: GoalKind) => KIND_INFO[kind].digits;
