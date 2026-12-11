"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { buttonClass, Spinner } from "@/components/submit-button";
import { Notice } from "@/components/ui";
import { plural } from "@/lib/utils/dates";
import { chooseXiaomiMember, disconnectXiaomi, pollXiaomiLogin, startXiaomiLogin, syncXiaomiNow, type XiaomiQr } from "@/app/actions/xiaomi";

// expiresAt is set on this device's clock, so a laptop clock that is off does not end the code early.
type Qr = Extract<XiaomiQr, { lp: string }> & { expiresAt: number };
type Phase = { kind: "idle" } | { kind: "loading" } | { kind: "qr"; qr: Qr } | { kind: "expired" } | { kind: "done" } | { kind: "error"; message: string };

function Q({ children }: { children: React.ReactNode }) {
  return <b className="font-semibold">«{children}»</b>;
}

/** QR login: shows the code, waits for the scan in Xiaomi Home, then the page reloads. */
export function XiaomiConnect({ connected }: { connected: boolean }) {
  const router = useRouter();
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [left, setLeft] = useState(0);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  // Keep asking the server (each call waits up to 25 s) until the code is scanned or expires.
  useEffect(() => {
    if (phase.kind !== "qr") return;
    const qr = phase.qr;
    let stop = false;
    (async () => {
      while (!stop && alive.current && Date.now() < qr.expiresAt) {
        let res;
        try {
          res = await pollXiaomiLogin(qr.lp);
        } catch {
          await new Promise((r) => setTimeout(r, 3000)); // network hiccup: try again
          continue;
        }
        if (stop || !alive.current) return;
        if (res.status === "ok") {
          setPhase({ kind: "done" });
          setTimeout(() => router.refresh(), 6000);
          return;
        }
        if (res.status === "expired") return setPhase({ kind: "expired" });
        if (res.status === "error") return setPhase({ kind: "error", message: res.error });
      }
      if (!stop && alive.current) setPhase({ kind: "expired" });
    })();
    const tick = setInterval(() => setLeft(Math.max(0, Math.round((qr.expiresAt - Date.now()) / 1000))), 1000);
    return () => {
      stop = true;
      clearInterval(tick);
    };
  }, [phase, router]);

  const start = async () => {
    setPhase({ kind: "loading" });
    const res = await startXiaomiLogin();
    if ("error" in res) return setPhase({ kind: "error", message: res.error });
    setLeft(res.ttlS);
    setPhase({ kind: "qr", qr: { ...res, expiresAt: Date.now() + res.ttlS * 1000 } });
  };

  if (phase.kind === "done") {
    return <Notice tone="ok">Вход выполнен! Загружаю взвешивания и всю историю с весов, это займёт до пары минут. Страница обновится сама.</Notice>;
  }

  if (phase.kind === "qr") {
    const { qr } = phase;
    return (
      <div className="space-y-3">
        <div className="mx-auto w-56 rounded-2xl bg-white p-3">
          {qr.qrSvg ? (
            // SVG made on our server from Xiaomi's login link.
            <div aria-label="QR-код для входа в Xiaomi" role="img" dangerouslySetInnerHTML={{ __html: qr.qrSvg }} />
          ) : qr.qrImage ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={qr.qrImage} alt="QR-код для входа в Xiaomi" className="size-full" />
          ) : null}
        </div>
        <ol className="list-decimal space-y-1.5 pl-5 text-sm">
          <li>
            Откройте на iPhone приложение <b>Xiaomi Home</b>.
          </li>
          <li>
            На главном экране нажмите <Q>+</Q> вверху справа, потом <Q>Сканировать</Q> (Scan).
          </li>
          <li>Наведите камеру на этот код и подтвердите вход на телефоне.</li>
        </ol>
        <p className="text-xs text-ink-2">
          Если Xiaomi пишет «Члены семьи не могут добавлять устройства», значит вы в чужом доме Xiaomi Home. Нажмите название дома вверху слева, откройте управление
          домами и создайте свой дом, перейдите в него и нажмите <Q>+</Q> → <Q>Сканировать</Q>. Весы останутся на месте, а код войдёт именно в ваш аккаунт: в нём
          хранятся ваши взвешивания.
        </p>
        <p className="text-xs text-ink-2">
          Если эта страница открыта на том же телефоне: сделайте скриншот кода, а в сканере Xiaomi Home выберите его из фото (значок картинки). Код действует ещё{" "}
          {Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}.
        </p>
        <p className="flex items-center gap-2 text-sm text-ink-2">
          <Spinner /> Жду, когда код отсканируют…
        </p>
        <button type="button" className={buttonClass("ghost")} onClick={() => setPhase({ kind: "idle" })}>
          Отмена
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {phase.kind === "expired" && <Notice tone="warn">Код устарел. Покажите новый и отсканируйте его.</Notice>}
      {phase.kind === "error" && <Notice tone="error">{phase.message}</Notice>}
      <button type="button" className={buttonClass(connected ? "secondary" : "primary")} disabled={phase.kind === "loading"} onClick={start}>
        {phase.kind === "loading" && <Spinner />}
        {connected ? "Войти в Xiaomi заново" : phase.kind === "expired" ? "Показать новый код" : "Подключить весы Xiaomi"}
      </button>
    </div>
  );
}

export function XiaomiActions() {
  const router = useRouter();
  const [msg, setMsg] = useState<{ ok?: string; error?: string } | null>(null);
  const [pending, startTransition] = useTransition();
  const run = (fn: () => Promise<{ ok?: string; error?: string }>) =>
    startTransition(async () => {
      const r = await fn();
      setMsg(r);
      router.refresh();
    });
  return (
    <div className="space-y-2">
      {msg?.ok && <Notice tone="ok">{msg.ok}</Notice>}
      {msg?.error && <Notice tone="error">{msg.error}</Notice>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={buttonClass("secondary")} disabled={pending} onClick={() => run(syncXiaomiNow)}>
          {pending && <Spinner />}
          Загрузить сейчас
        </button>
        <button
          type="button"
          className={buttonClass("danger")}
          disabled={pending}
          onClick={() => {
            if (confirm("Отключить весы Xiaomi? Уже загруженные взвешивания останутся.")) run(disconnectXiaomi);
          }}
        >
          Отключить
        </button>
      </div>
    </div>
  );
}

/**
 * Which scale profile is mine. Nothing is imported until a profile is picked (or matches the
 * person's name): one Xiaomi account can hold another family member's weighings.
 */
export function XiaomiMembers({
  members,
  current,
  chosen,
}: {
  members: Array<{ name: string; count: number; weight: number | null }>;
  current: string | null;
  chosen: boolean;
}) {
  const router = useRouter();
  const [msg, setMsg] = useState<{ ok?: string; error?: string } | null>(null);
  const [pending, startTransition] = useTransition();
  const pick = (name: string | null) =>
    startTransition(async () => {
      setMsg(await chooseXiaomiMember(name));
      router.refresh();
    });
  const none = chosen && current == null;
  return (
    <div className="space-y-2">
      <p className="text-sm text-ink-2">
        {current == null && !chosen
          ? "В этом аккаунте Xiaomi есть профили с весов. Какой из них ваш? Пока вы не выберете, взвешивания не загружаются."
          : none
            ? "Вы отметили, что ни один профиль не ваш, поэтому взвешивания не загружаются."
            : "Чьи взвешивания ваши?"}
      </p>
      <div className="flex flex-wrap gap-2">
        {members.map((m) => (
          <button
            key={m.name}
            type="button"
            disabled={pending || m.name === current}
            aria-pressed={m.name === current}
            onClick={() => pick(m.name)}
            className={m.name === current ? buttonClass("primary") : buttonClass("secondary")}
          >
            {m.name || "Без имени"}{" "}
            <span className="text-xs font-normal opacity-80">
              · {m.count} {plural(m.count, ["взвешивание", "взвешивания", "взвешиваний"])}
              {m.weight != null && <> · последний вес {m.weight.toLocaleString("ru-RU", { maximumFractionDigits: 1 })} кг</>}
            </span>
          </button>
        ))}
        <button type="button" disabled={pending || none} aria-pressed={none} onClick={() => pick(null)} className={none ? buttonClass("primary") : buttonClass("ghost")}>
          Ни один не мой
        </button>
      </div>
      {msg?.ok && <Notice tone="ok">{msg.ok}</Notice>}
      {msg?.error && <Notice tone="error">{msg.error}</Notice>}
    </div>
  );
}
