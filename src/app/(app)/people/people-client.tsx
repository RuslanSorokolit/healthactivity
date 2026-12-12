"use client";

import clsx from "clsx";
import { useActionState, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Camera, Check, Upload, X } from "lucide-react";
import type { FormState } from "@/app/actions/auth";
import { createChallenge, leaveChallenge, respondChallenge, submitProof, voteProof } from "@/app/actions/challenges";
import { METRICS, METRIC_KEYS, TEAM_DEFAULTS, autoTitle, comboTitle, defaultTarget, listMetrics, periodWord, type Metric, type Mode, type ProofKind } from "@/lib/challenges/rules";
import { plural } from "@/lib/utils/dates";
import { fmt } from "@/lib/utils/num";
import { resizeImage } from "@/lib/image-client";
import { videoPoster, withFirstFrame } from "@/lib/video-client";
import { Avatar } from "@/components/game";
import { SubmitButton, Spinner, buttonClass } from "@/components/submit-button";
import { Notice } from "@/components/ui";

// ---------------------------------------------------------------------------
// Answering, leaving, voting
// ---------------------------------------------------------------------------

export function RespondButtons({ id, compact = false }: { id: string; compact?: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [state, setState] = useState<FormState>({});
  const answer = (accept: boolean) =>
    start(async () => {
      const res = await respondChallenge(id, accept);
      setState(res);
      router.refresh();
    });
  if (state.ok) return <p className="text-sm text-good-ink">{state.ok}</p>;
  return (
    <div className="space-y-2">
      <div className={clsx("flex gap-2", compact && "justify-end")}>
        <button type="button" disabled={pending} onClick={() => answer(true)} className={clsx(buttonClass("primary"), !compact && "flex-1")}>
          {pending ? <Spinner /> : <Check aria-hidden className="size-4" />} Принять
        </button>
        <button type="button" disabled={pending} onClick={() => answer(false)} className={clsx(buttonClass("secondary"), !compact && "flex-1")}>
          Отказаться
        </button>
      </div>
      {state.error && <Notice tone="error">{state.error}</Notice>}
    </div>
  );
}

export function LeaveButton({ id, cancel }: { id: string; cancel: boolean }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const question = cancel ? "Отменить вызов? Приглашения пропадут." : "Выйти из вызова? Вернуться в него будет нельзя.";
  return (
    <div>
      <button
        type="button"
        disabled={pending}
        onClick={() => {
          if (!confirm(question)) return;
          start(async () => {
            const res = await leaveChallenge(id);
            if (res?.error) setError(res.error);
          });
        }}
        className="text-sm text-critical-ink disabled:opacity-50"
      >
        {pending ? "Минутку…" : cancel ? "Отменить вызов" : "Выйти из вызова"}
      </button>
      {error && <p className="mt-1 text-sm text-critical-ink">{error}</p>}
    </div>
  );
}

export function VoteButtons({ id, subjectId, name, myVote }: { id: string; subjectId: string; name: string; myVote: boolean | null }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [rejecting, setRejecting] = useState(false);
  const [comment, setComment] = useState("");
  const [state, setState] = useState<FormState>({});
  const vote = (approve: boolean) =>
    start(async () => {
      const res = await voteProof(id, subjectId, approve, approve ? undefined : comment);
      setState(res);
      setRejecting(false);
      router.refresh();
    });

  if (rejecting) {
    return (
      <div className="space-y-2">
        <label className="block">
          <span className="mb-1 block text-sm text-ink-2">Что не так? {name} увидит это и сможет прислать новое доказательство.</span>
          <input className="field" value={comment} onChange={(e) => setComment(e.target.value)} maxLength={200} placeholder="Например: не видно, что мячей три" />
        </label>
        <div className="flex gap-2">
          <button type="button" disabled={pending} onClick={() => vote(false)} className={buttonClass("danger")}>
            {pending && <Spinner />} Не засчитать
          </button>
          <button type="button" disabled={pending} onClick={() => setRejecting(false)} className={buttonClass("ghost")}>
            Назад
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className="space-y-2">
      {myVote !== null && <p className="text-xs text-ink-2">Ваша оценка: {myVote ? "засчитано" : "не засчитано"}. Можно передумать.</p>}
      <div className="flex flex-wrap gap-2">
        {myVote !== true && (
          <button type="button" disabled={pending} onClick={() => vote(true)} className={buttonClass("primary")}>
            {pending ? <Spinner /> : <Check aria-hidden className="size-4" />} Засчитать
          </button>
        )}
        {myVote !== false && (
          <button type="button" disabled={pending} onClick={() => setRejecting(true)} className={buttonClass("secondary")}>
            <X aria-hidden className="size-4" /> Не засчитать
          </button>
        )}
      </div>
      {state.error && <Notice tone="error">{state.error}</Notice>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Proof upload: straight from the browser to private storage (videos are too big for the server)
// ---------------------------------------------------------------------------

const MAX_VIDEO_MB = 50;
const VIDEO_EXT: Record<string, string> = { "video/mp4": "mp4", "video/quicktime": "mov", "video/webm": "webm" };

export function ProofUpload({ id, userId, proof, replacing }: { id: string; userId: string; proof: ProofKind; replacing: boolean }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [poster, setPoster] = useState<string | null>(null);
  const previewRef = useRef<string | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [state, setState] = useState<FormState>({});

  const accept = proof === "photo" ? "image/*" : proof === "video" ? "video/*" : "image/*,video/*";
  const what = proof === "photo" ? "фото" : proof === "video" ? "видео" : "фото или видео";
  const isVideo = file?.type.startsWith("video/") ?? false;

  function choose(f: File | null) {
    setState({});
    if (previewRef.current) URL.revokeObjectURL(previewRef.current);
    const url = f ? URL.createObjectURL(f) : null;
    previewRef.current = url;
    setFile(f);
    setPreview(url);
    setPoster(null);
    // iPhone shows a black box for a picked video; draw its first frame as the cover.
    if (url && f?.type.startsWith("video/")) {
      void videoPoster(url).then((p) => {
        if (p && previewRef.current === url) setPoster(p);
      });
    }
  }

  useEffect(
    () => () => {
      if (previewRef.current) URL.revokeObjectURL(previewRef.current);
    },
    [],
  );

  async function send() {
    if (!file) return;
    setState({});
    if (proof === "photo" && isVideo) return setState({ error: "Здесь нужно фото." });
    if (proof === "video" && !isVideo) return setState({ error: "Здесь нужно видео." });
    try {
      let body: Blob = file;
      let type = file.type;
      let ext = "jpg";
      if (isVideo) {
        ext = VIDEO_EXT[file.type] ?? "";
        if (!ext) return setState({ error: "Этот формат видео не подходит. Снимите видео обычной камерой телефона." });
        if (file.size > MAX_VIDEO_MB * 1024 * 1024) {
          return setState({ error: `Видео больше ${MAX_VIDEO_MB} МБ. Обрежьте его в приложении «Фото» (кнопка «Изменить») или снимите покороче, до 30–40 секунд.` });
        }
      } else {
        setBusy("Готовлю фото…");
        body = await resizeImage(file, 1600, 0.85);
        type = "image/jpeg";
      }
      setBusy(isVideo ? "Загружаю видео… Не закрывайте страницу." : "Загружаю…");
      const path = `${id}/${userId}/${Date.now().toString(36)}.${ext}`;
      // Loaded only when a proof is uploaded: keeps ~75 KB of Supabase code off the «Люди» page.
      const { createClient } = await import("@/lib/supabase/client");
      const { error } = await createClient().storage.from("proofs").upload(path, body, { contentType: type, upsert: false });
      if (error) throw new Error(error.message);
      setBusy("Сохраняю…");
      const res = await submitProof(id, { path, type: isVideo ? "video" : "photo", note });
      setState(res);
      if (res.ok) {
        choose(null);
        setNote("");
        router.refresh();
      }
    } catch {
      setState({ error: "Не получилось загрузить. Проверьте интернет и попробуйте ещё раз." });
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-3">
      <input
        ref={input}
        type="file"
        accept={accept}
        className="sr-only"
        onChange={(e) => {
          const f = e.target.files?.[0];
          // Cleared so the same file can be picked again; closing the picker keeps the current choice.
          e.target.value = "";
          if (f) choose(f);
        }}
      />
      {!file ? (
        <button type="button" onClick={() => input.current?.click()} className={clsx(buttonClass(replacing ? "secondary" : "primary"), "w-full")}>
          <Camera aria-hidden className="size-4" /> {replacing ? `Прислать другое ${what}` : `Добавить ${what}`}
        </button>
      ) : (
        <>
          <div className="flex items-center justify-between gap-3">
            <p className="text-sm text-ink-2">{isVideo ? "Выбрано видео" : "Выбрано фото"}</p>
            <button
              type="button"
              disabled={busy != null}
              onClick={() => choose(null)}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-line-2 bg-surface-2 px-3 text-sm font-medium text-ink-2 transition hover:bg-surface-3 hover:text-ink active:scale-[0.98] disabled:opacity-60"
            >
              <X aria-hidden className="size-4" /> Убрать
            </button>
          </div>
          <div className="overflow-hidden rounded-2xl border border-line bg-black/30">
            {isVideo ? (
              <video
                key={preview ?? ""}
                src={preview ? withFirstFrame(preview) : undefined}
                poster={poster ?? undefined}
                controls
                playsInline
                preload="metadata"
                className="max-h-80 w-full"
              />
            ) : (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={preview ?? undefined} alt="Ваше доказательство" className="max-h-80 w-full object-contain" />
            )}
          </div>
          <label className="block">
            <span className="mb-1 block text-sm text-ink-2">Комментарий (необязательно)</span>
            <input className="field" value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} placeholder="Например: получилось с 5-й попытки 😅" />
          </label>
          <div className="flex gap-2">
            <button type="button" disabled={busy != null} onClick={send} className={clsx(buttonClass("primary"), "flex-1")}>
              {busy ? <Spinner /> : <Upload aria-hidden className="size-4" />} {busy ?? "Отправить"}
            </button>
            <button type="button" disabled={busy != null} onClick={() => input.current?.click()} className={buttonClass("secondary")}>
              Другой файл
            </button>
          </div>
        </>
      )}
      {state.error && <Notice tone="error">{state.error}</Notice>}
      {state.ok && <Notice tone="ok">{state.ok}</Notice>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// New challenge
// ---------------------------------------------------------------------------

export interface PickPerson {
  id: string;
  name: string;
  avatar: string | null;
  level: number;
}

export interface PickGroup {
  id: string;
  name: string;
  emoji: string;
  members: number;
  /** Everyone in the group (for filling a team in one tap). */
  memberIds: string[];
}

const PERIODS = [
  { days: 1, label: "1 день" },
  { days: 3, label: "3 дня" },
  { days: 7, label: "Неделя" },
  { days: 14, label: "2 недели" },
  { days: 30, label: "30 дней" },
] as const;

const TEMPLATES: Array<{ emoji: string; title: string; proof: ProofKind; days: number }> = [
  { emoji: "🤹", title: "Научиться жонглировать тремя мячами", proof: "video", days: 14 },
  { emoji: "💪", title: "Отжаться 50 раз подряд", proof: "video", days: 30 },
  { emoji: "🧱", title: "Простоять в планке 3 минуты", proof: "video", days: 14 },
  { emoji: "🏃", title: "Пробежать 5 км без остановки", proof: "any", days: 14 },
  { emoji: "🧘", title: "Достать ладонями до пола, не сгибая колени", proof: "photo", days: 30 },
  { emoji: "🥗", title: "Приготовить полезный ужин", proof: "photo", days: 3 },
  { emoji: "🌅", title: "Встретить рассвет на прогулке", proof: "photo", days: 7 },
  { emoji: "🧊", title: "Простоять минуту под холодным душем", proof: "video", days: 7 },
];

const PROOFS: Array<{ value: ProofKind; label: string }> = [
  { value: "video", label: "Видео" },
  { value: "photo", label: "Фото" },
  { value: "any", label: "Фото или видео" },
];

function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={clsx(
        "inline-flex min-h-10 items-center gap-1.5 rounded-xl border px-3 text-left text-sm font-medium transition-colors",
        active ? "border-accent/60 bg-accent-wash text-ink" : "border-line-2 bg-surface-2 text-ink-2 hover:bg-surface-3",
      )}
    >
      {children}
    </button>
  );
}

export function ChallengeForm({
  people,
  groups,
  preset,
}: {
  people: PickPerson[];
  groups: PickGroup[];
  preset: { with: string[]; group: string | null; kind: "metric" | "custom"; teams?: boolean; me: string };
}) {
  const [state, action] = useActionState<FormState, FormData>(createChallenge, {});
  const [group, setGroup] = useState<string | null>(preset.group);
  const [picked, setPicked] = useState<Set<string>>(() => new Set(preset.with.filter((id) => people.some((p) => p.id === id))));
  const [kind, setKind] = useState<"metric" | "custom">(preset.kind);
  // One measure is a classic challenge; several make a «многоборье».
  const [metrics, setMetrics] = useState<Metric[]>(["steps"]);
  const [mode, setMode] = useState<Mode>("most");
  const [targets, setTargets] = useState<Partial<Record<Metric, string>>>({});
  const [days, setDays] = useState(7);
  const [start, setStart] = useState<"today" | "tomorrow">("today");
  const [title, setTitle] = useState("");
  const [proof, setProof] = useState<ProofKind>("video");
  const [q, setQ] = useState("");
  // Team against team.
  const [teamMode, setTeamMode] = useState(Boolean(preset.teams));
  const [teamA, setTeamA] = useState<Set<string>>(() => new Set());
  const [teamB, setTeamB] = useState<Set<string>>(() => new Set());
  const [names, setNames] = useState<[string, string]>([TEAM_DEFAULTS[0].name, TEAM_DEFAULTS[1].name]);
  const [emojis, setEmojis] = useState<[string, string]>([TEAM_DEFAULTS[0].emoji, TEAM_DEFAULTS[1].emoji]);
  const query = q.toLocaleLowerCase("ru").replaceAll("ё", "е").trim();
  // A long list gets a search; the people already picked always stay in view.
  const pickable = query ? people.filter((p) => picked.has(p.id) || p.name.toLocaleLowerCase("ru").replaceAll("ё", "е").includes(query)) : people;

  const combo = metrics.length > 1;
  const suggested = useMemo(() => Object.fromEntries(METRIC_KEYS.map((m) => [m, defaultTarget(m, days)])) as Record<Metric, number>, [days]);
  const targetOf = (m: Metric) => Number((targets[m] ?? "").replace(/\s/g, "").replace(",", ".")) || suggested[m];
  const teamsTitle = `${names[0] || TEAM_DEFAULTS[0].name} vs ${names[1] || TEAM_DEFAULTS[1].name}`;
  const metricTitle = teamMode
    ? `${teamsTitle}: ${combo ? "многоборье" : METRICS[metrics[0]].label.toLowerCase()} ${periodWord(days)}`
    : combo
      ? comboTitle(metrics, mode, days)
      : autoTitle(metrics[0], mode, mode === "target" ? targetOf(metrics[0]) : null, days);
  /** Adds or removes a measure; the last one stays. Order follows the list. */
  const toggleMetric = (m: Metric) =>
    setMetrics((prev) => (prev.includes(m) ? (prev.length > 1 ? prev.filter((x) => x !== m) : prev) : METRIC_KEYS.filter((x) => x === m || prev.includes(x))));
  const who = group ? groups.find((g) => g.id === group) : null;
  const count = teamMode ? teamA.size + teamB.size : who ? who.members - 1 : picked.size;

  /** Puts a person into team 1 or 2 (out of the other one), or takes them out. */
  const toggleTeam = (team: 1 | 2, id: string) => {
    const [mine, setMine, setOther] = team === 1 ? [teamA, setTeamA, setTeamB] : [teamB, setTeamB, setTeamA];
    const adding = !mine.has(id);
    setMine((prev) => {
      const next = new Set(prev);
      if (adding) next.add(id);
      else next.delete(id);
      return next;
    });
    if (adding)
      setOther((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
  };
  /** One tap: the whole group becomes this team (you always play for your own team). */
  const fillTeam = (team: 1 | 2, g: PickGroup) => {
    const ids = g.memberIds.filter((id) => id !== preset.me && (team === 1 || !teamA.has(id)));
    if (team === 1) {
      setTeamA(new Set(ids));
      setTeamB((prev) => new Set([...prev].filter((id) => !ids.includes(id))));
    } else setTeamB(new Set(ids));
    setNames((n) => (team === 1 ? [g.name, n[1]] : [n[0], g.name]));
    setEmojis((e) => (team === 1 ? [g.emoji, e[1]] : [e[0], g.emoji]));
  };

  const toggle = (id: string) => {
    setGroup(null);
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <form action={action} className="space-y-5">
      <input type="hidden" name="kind" value={kind} />
      <input type="hidden" name="metrics" value={metrics.join(",")} />
      <input type="hidden" name="mode" value={mode} />
      <input type="hidden" name="days" value={days} />
      <input type="hidden" name="start" value={start} />
      <input type="hidden" name="proof" value={proof} />
      <input type="hidden" name="with" value={group || teamMode ? "" : [...picked].join(",")} />
      <input type="hidden" name="group" value={teamMode ? "" : (group ?? "")} />
      {teamMode && (
        <>
          <input type="hidden" name="teams" value="1" />
          <input type="hidden" name="team_a" value={[...teamA].join(",")} />
          <input type="hidden" name="team_b" value={[...teamB].join(",")} />
          <input type="hidden" name="team_a_emoji" value={emojis[0]} />
          <input type="hidden" name="team_b_emoji" value={emojis[1]} />
        </>
      )}
      {kind === "metric" && mode === "target" && metrics.map((m) => <input key={m} type="hidden" name={`target_${m}`} value={String(targetOf(m))} />)}

      <fieldset>
        <legend className="mb-2 text-sm font-semibold">Кого вызываете</legend>
        <div className="mb-3 grid grid-cols-2 gap-2">
          <Chip active={!teamMode} onClick={() => setTeamMode(false)}>
            👤 Конкретных людей
          </Chip>
          <Chip
            active={teamMode}
            onClick={() => {
              setTeamMode(true);
              setKind("metric");
              setMode("most");
            }}
          >
            ⚔️ Команда на команду
          </Chip>
        </div>
        {teamMode ? (
          <div className="space-y-4">
            {([1, 2] as const).map((team) => {
              const members = team === 1 ? teamA : teamB;
              const other = team === 1 ? teamB : teamA;
              return (
                <div key={team} className="rounded-2xl border border-line bg-surface-2/60 p-3">
                  <div className="mb-2 flex items-center gap-2">
                    <span aria-hidden className="text-xl">
                      {emojis[team - 1]}
                    </span>
                    <input
                      className="field !py-2"
                      name={team === 1 ? "team_a_name" : "team_b_name"}
                      value={names[team - 1]}
                      onChange={(e) => setNames((n) => (team === 1 ? [e.target.value, n[1]] : [n[0], e.target.value]))}
                      maxLength={30}
                      aria-label={team === 1 ? "Название вашей команды" : "Название команды соперников"}
                    />
                  </div>
                  <p className="mb-2 text-xs text-ink-2">{team === 1 ? "Вы уже в этой команде. Добавьте тех, кто будет играть с вами." : "Выберите соперников."}</p>
                  {groups.length > 0 && (
                    <div className="mb-2 flex flex-wrap gap-1.5">
                      {groups.map((g) => (
                        <button
                          key={g.id}
                          type="button"
                          onClick={() => fillTeam(team, g)}
                          className="inline-flex min-h-8 items-center gap-1 rounded-full border border-dashed border-line-2 px-2.5 text-xs font-medium text-ink-2 hover:bg-surface-3"
                        >
                          <span aria-hidden>{g.emoji}</span> Вся группа «{g.name}»
                        </button>
                      ))}
                    </div>
                  )}
                  <div className="flex flex-wrap gap-1.5">
                    {pickable.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        aria-pressed={members.has(p.id)}
                        onClick={() => toggleTeam(team, p.id)}
                        className={clsx(
                          "inline-flex min-h-10 items-center gap-1.5 rounded-full border py-1 pl-1 pr-2.5 text-sm font-medium transition-colors",
                          members.has(p.id) ? "border-accent/60 bg-accent-wash text-ink" : other.has(p.id) ? "border-line bg-transparent text-ink-3" : "border-line-2 bg-surface-2 text-ink-2 hover:bg-surface-3",
                        )}
                      >
                        <Avatar id={p.id} name={p.name} avatar={p.avatar} size={28} />
                        {p.name}
                        {members.has(p.id) && <Check aria-hidden className="size-4 text-accent" />}
                      </button>
                    ))}
                  </div>
                </div>
              );
            })}
            <p className="text-xs text-ink-3">Побеждает команда с лучшим средним результатом на человека, поэтому неважно, сколько людей в каждой команде.</p>
          </div>
        ) : (
          <>
          {people.length > 8 && (
            <input
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              // Enter must not send the whole challenge form.
              onKeyDown={(e) => e.key === "Enter" && e.preventDefault()}
              placeholder="Найти по имени"
              aria-label="Найти человека"
              className="field mb-2"
              enterKeyHint="search"
              autoComplete="off"
            />
          )}
          <div className="flex flex-wrap gap-2">
            {pickable.map((p) => (
              <button
                key={p.id}
                type="button"
                aria-pressed={!group && picked.has(p.id)}
                onClick={() => toggle(p.id)}
                className={clsx(
                  "inline-flex min-h-11 items-center gap-2 rounded-full border py-1 pl-1 pr-3 text-sm font-medium transition-colors",
                  !group && picked.has(p.id) ? "border-accent/60 bg-accent-wash text-ink" : "border-line-2 bg-surface-2 text-ink-2 hover:bg-surface-3",
                )}
              >
                <Avatar id={p.id} name={p.name} avatar={p.avatar} size={32} />
                {p.name}
                {!group && picked.has(p.id) && <Check aria-hidden className="size-4 text-accent" />}
              </button>
            ))}
          </div>
          {groups.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-2">
              {groups.map((g) => (
                <Chip key={g.id} active={group === g.id} onClick={() => setGroup(group === g.id ? null : g.id)}>
                  <span aria-hidden>{g.emoji}</span> Вся группа «{g.name}»
                </Chip>
              ))}
            </div>
          )}
          <p className="mt-2 text-xs text-ink-3">Можно выбрать одного человека, нескольких или сразу всю группу.</p>
          </>
        )}
      </fieldset>

      <fieldset hidden={teamMode}>
        <legend className="mb-2 text-sm font-semibold">Какой вызов</legend>
        <div className="grid grid-cols-2 gap-2">
          <Chip active={kind === "metric"} onClick={() => setKind("metric")}>
            📊 По данным часов
          </Chip>
          <Chip active={kind === "custom"} onClick={() => setKind("custom")}>
            🎯 Своё задание
          </Chip>
        </div>
      </fieldset>

      {kind === "metric" ? (
        <>
          <fieldset>
            <legend className="mb-1 text-sm font-semibold">В чём соревнуетесь</legend>
            <p className="mb-2 text-xs text-ink-2">Можно выбрать несколько показателей сразу, например шаги, тренировки и сон.</p>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {METRIC_KEYS.map((m) => (
                <Chip key={m} active={metrics.includes(m)} onClick={() => toggleMetric(m)}>
                  <span aria-hidden>{METRICS[m].emoji}</span> <span className="min-w-0 flex-1">{METRICS[m].label}</span>
                  {metrics.includes(m) && combo && <Check aria-hidden className="size-4 shrink-0 text-accent" />}
                </Chip>
              ))}
            </div>
            <p className="mt-2 text-xs text-ink-3">
              Всё считается одинаково для Garmin, Apple Watch и Android-часов. «Очки усилий» начисляются за личные цели каждого, поэтому это самое честное
              сравнение для людей с разной формой.
            </p>
          </fieldset>
          <fieldset hidden={teamMode}>
            <legend className="mb-2 text-sm font-semibold">Как определить победителя</legend>
            <div className="grid grid-cols-2 gap-2">
              <Chip active={mode === "most"} onClick={() => setMode("most")}>
                🏆 {combo ? "Больше баллов" : "Больше всех"}
              </Chip>
              <Chip active={mode === "target"} onClick={() => setMode("target")}>
                🎯 {combo ? "Выполнить все цели" : "Дойти до цели"}
              </Chip>
            </div>
            {mode === "target" && (
              <div className="mt-3 space-y-3">
                {metrics.map((m) => (
                  <label key={m} className="block">
                    <span className="mb-1 block text-sm text-ink-2">
                      <span aria-hidden>{METRICS[m].emoji}</span> Цель на весь срок: {METRICS[m].label.toLowerCase()}
                    </span>
                    <input
                      className="field"
                      inputMode="numeric"
                      value={targets[m] ?? ""}
                      onChange={(e) => setTargets((t) => ({ ...t, [m]: e.target.value }))}
                      // Enter must not send the whole challenge form.
                      onKeyDown={(e) => e.key === "Enter" && e.preventDefault()}
                      placeholder={fmt(suggested[m])}
                    />
                  </label>
                ))}
                <p className="text-xs text-ink-3">
                  {combo ? "Победят все, кто выполнит каждую цель." : "Победят все, кто дойдёт до цели."} Серым подсказана цель, подходящая для этого срока: если
                  оставить поле пустым, возьмём её.
                </p>
              </div>
            )}
          </fieldset>
          {combo && (
            <div className="rounded-2xl border border-accent/30 bg-accent-wash px-3.5 py-3 text-sm">
              <p className="font-semibold">🏅 Как считаем {metrics.length} {plural(metrics.length, ["показатель", "показателя", "показателей"])}</p>
              <p className="mt-1 text-ink-2">
                {mode === "target" && !teamMode
                  ? `Для каждого показателя своя цель: ${listMetrics(metrics)}. Победят все, кто выполнит их все. В таблице видно, сколько процентов каждой цели уже сделано.`
                  : "По каждому показателю лидер получает 100 баллов, остальные — долю от его результата: у кого вдвое меньше шагов, тот получает 50. Баллы складываются, побеждает тот, у кого сумма больше."}
                {teamMode && " У команд сравнивается средняя сумма баллов на человека."}
              </p>
            </div>
          )}
        </>
      ) : (
        <>
          <fieldset>
            <legend className="mb-2 text-sm font-semibold">Идеи</legend>
            <div className="flex flex-wrap gap-2">
              {TEMPLATES.map((t) => (
                <Chip
                  key={t.title}
                  active={title === t.title}
                  onClick={() => {
                    setTitle(t.title);
                    setProof(t.proof);
                    setDays(t.days);
                  }}
                >
                  <span aria-hidden>{t.emoji}</span> {t.title}
                </Chip>
              ))}
            </div>
          </fieldset>
          <label className="block">
            <span className="mb-1 block text-sm font-semibold">Что нужно сделать</span>
            <input className="field" name="title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} required placeholder="Например: научиться жонглировать" />
          </label>
          <label className="block">
            <span className="mb-1 block text-sm text-ink-2">Условия (необязательно)</span>
            <textarea className="field min-h-20" name="details" maxLength={500} placeholder="Например: 3 мяча, минимум 20 бросков без падения" />
          </label>
          <fieldset>
            <legend className="mb-2 text-sm font-semibold">Доказательство</legend>
            <div className="flex flex-wrap gap-2">
              {PROOFS.map((p) => (
                <Chip key={p.value} active={proof === p.value} onClick={() => setProof(p.value)}>
                  {p.label}
                </Chip>
              ))}
            </div>
            <p className="mt-2 text-xs text-ink-3">
              Каждый присылает доказательство, а остальные решают, засчитать ли его. Если до конца срока никто не возразит, оно засчитается автоматически.
            </p>
          </fieldset>
        </>
      )}

      <fieldset>
        <legend className="mb-2 text-sm font-semibold">Срок</legend>
        <div className="flex flex-wrap gap-2">
          {PERIODS.map((p) => (
            <Chip key={p.days} active={days === p.days} onClick={() => setDays(p.days)}>
              {p.label}
            </Chip>
          ))}
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <Chip active={start === "today"} onClick={() => setStart("today")}>
            Начать сегодня
          </Chip>
          <Chip active={start === "tomorrow"} onClick={() => setStart("tomorrow")}>
            Начать завтра
          </Chip>
        </div>
      </fieldset>

      {kind === "metric" && (
        <div className="rounded-2xl border border-line bg-surface-2 px-3.5 py-3 text-sm">
          <span className="text-ink-2">Название: </span>
          <b>{metricTitle}</b>
        </div>
      )}

      {state.error && <Notice tone="error">{state.error}</Notice>}
      <SubmitButton pendingText="Отправляю…" className="w-full">
        {count > 1 ? `Бросить вызов (${count} ${plural(count, ["человек", "человека", "человек"])})` : "Бросить вызов"}
      </SubmitButton>
    </form>
  );
}
