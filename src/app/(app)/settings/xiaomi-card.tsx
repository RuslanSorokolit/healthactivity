import type { SupabaseClient } from "@supabase/supabase-js";
import { formatDayRu, formatTimeIn, localDate } from "@/lib/utils/dates";
import { configOf } from "@/lib/sources/xiaomi/sync";
import { Card, Notice } from "@/components/ui";
import { AutoRefresh } from "../today-client";
import { XiaomiActions, XiaomiConnect, XiaomiMembers } from "./xiaomi-client";

export interface XiaomiConn {
  status: string;
  last_success_at: string | null;
  last_sync_at: string | null;
  last_error: string | null;
  config: unknown;
}

export async function loadXiaomi(supabase: SupabaseClient, userId: string) {
  const [conn, count, latest] = await Promise.all([
    supabase.from("source_connections").select("status, last_success_at, last_sync_at, last_error, config").eq("user_id", userId).eq("source", "xiaomi").maybeSingle(),
    supabase.from("body_measurements").select("id", { count: "exact", head: true }).eq("user_id", userId).eq("source", "xiaomi"),
    supabase.from("body_measurements").select("date").eq("user_id", userId).eq("source", "xiaomi").order("measured_at", { ascending: false }).limit(1).maybeSingle(),
  ]);
  return { conn: (conn.data as XiaomiConn | null) ?? null, count: count.count ?? 0, latestDate: (latest.data?.date as string | undefined) ?? null };
}

export function XiaomiCard({ data, timezone }: { data: Awaited<ReturnType<typeof loadXiaomi>>; timezone: string }) {
  const { conn, count, latestDate } = data;
  const connected = Boolean(conn && conn.status !== "disconnected");
  const cfg = configOf(conn?.config);
  // Right after the QR login the history loads in the background: keep the card fresh.
  const loading = connected && conn!.status === "active" && !conn!.last_success_at && count === 0;
  const named = (cfg.members ?? []).filter((m) => m.count > 0);

  return (
    <Card title="Умные весы Xiaomi" className="scroll-mt-4">
      <div id="xiaomi" />
      {!connected ? (
        <div className="space-y-3 text-sm">
          <p>
            Если ваши весы подключены к приложению <b>Xiaomi Home</b>, приложение будет само забирать каждое взвешивание: вес, процент жира, мышцы, висцеральный жир,
            воду, кости, белок, обмен веществ и «возраст» по весам. И всю прошлую историю.
          </p>
          <p className="text-ink-2">Пароль вводить не нужно: вы просто сканируете QR-код в Xiaomi Home. Удобнее открыть эту страницу на ноутбуке.</p>
          <XiaomiConnect connected={false} />
        </div>
      ) : (
        <div className="space-y-3 text-sm">
          {loading && <AutoRefresh seconds={8} maxMinutes={4} />}
          <div className="space-y-1">
            <p>
              Статус:{" "}
              <span className="font-medium">
                {conn!.status === "active" ? "подключено" : conn!.status === "expired" ? "нужен новый вход" : "ошибка"}
              </span>
            </p>
            {cfg.scales?.length ? <p className="text-ink-2">Весы: {cfg.scales.map((s) => s.name).join(", ")}</p> : null}
            {conn!.last_success_at && (
              <p className="text-ink-2">
                Последняя загрузка: {formatDayRu(localDate(timezone, new Date(conn!.last_success_at)))}, {formatTimeIn(timezone, conn!.last_success_at)}
              </p>
            )}
            <p className="text-ink-2">
              Взвешиваний загружено: {count}
              {latestDate && <> · последнее {formatDayRu(latestDate)}</>}
            </p>
            {cfg.last_time != null && cfg.history_done === false && <p className="text-ink-2">Старая история догружается по частям при каждой синхронизации.</p>}
          </div>
          {loading && <Notice tone="info">Загружаю взвешивания с весов…</Notice>}
          {conn!.status === "expired" && conn!.last_error === "wrong_account" && (
            <Notice tone="warn">
              В подключённом аккаунте Xiaomi были взвешивания другого человека, поэтому я их убрал из вашего аккаунта. Войдите своим аккаунтом Xiaomi: нажмите кнопку ниже и
              отсканируйте код в своём Xiaomi Home.
            </Notice>
          )}
          {conn!.status === "expired" && conn!.last_error !== "wrong_account" && (
            <Notice tone="warn">Xiaomi просит войти заново. Нажмите кнопку ниже и отсканируйте новый QR-код в Xiaomi Home.</Notice>
          )}
          {conn!.status === "error" && conn!.last_error === "no_scale" && (
            <Notice tone="warn">В этом аккаунте Xiaomi не нашлось весов. Проверьте, что весы добавлены в Xiaomi Home в том же аккаунте, с которого сканировали код.</Notice>
          )}
          {conn!.status === "error" && conn!.last_error && conn!.last_error !== "no_scale" && <Notice tone="error">Последняя загрузка не удалась: {conn!.last_error}</Notice>}
          {conn!.status !== "expired" && (named.length > 1 || (named.length > 0 && cfg.member == null)) && (
            <XiaomiMembers
              members={named.map((m) => ({ name: m.name, count: m.count, weight: m.weight ?? null }))}
              current={cfg.member ?? null}
              chosen={Boolean(cfg.member_chosen)}
            />
          )}
          {conn!.status === "expired" ? <XiaomiConnect connected /> : <XiaomiActions />}
          <p className="text-xs text-ink-2">
            Xiaomi не даёт открытого доступа к данным, поэтому подключение неофициальное и может перестать работать, если Xiaomi что-то поменяет. Пароль не хранится,
            только ключ входа в зашифрованном хранилище. Кнопка «Отключить» его удаляет.
          </p>
        </div>
      )}
    </Card>
  );
}
