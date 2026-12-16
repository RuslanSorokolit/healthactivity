"use client";

import clsx from "clsx";
import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Bell, BellOff, Send } from "lucide-react";
import { sendTestPush, setNotify } from "@/app/actions/notify";
import type { FormState } from "@/app/actions/auth";
import type { NotifyKind, NotifyPrefs } from "@/lib/push/prefs";
import { Spinner, buttonClass } from "@/components/submit-button";
import { Notice } from "@/components/ui";

type Support = "checking" | "ok" | "ios-browser" | "unsupported";

function toKey(base64: string): Uint8Array<ArrayBuffer> {
  const pad = "=".repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

function deviceName(): string {
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return "iPhone";
  if (/iPad/.test(ua)) return "iPad";
  if (/Android/.test(ua)) return "Android";
  if (/Mac OS X/.test(ua)) return "Mac";
  if (/Windows/.test(ua)) return "Windows";
  return "Браузер";
}

async function registration(): Promise<ServiceWorkerRegistration> {
  const existing = await navigator.serviceWorker.getRegistration("/");
  if (existing) return existing;
  return navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" });
}

const KINDS: Array<{ kind: NotifyKind; title: string; text: string }> = [
  { kind: "challenges", title: "Вызовы и группы", text: "Вас вызвали или пригласили в группу, кто-то принял вызов, нужно оценить доказательство, итоги" },
  { kind: "morning", title: "Утренний совет", text: "Когда план на день готов (после синхронизации часов)" },
  { kind: "evening", title: "Вечернее напоминание об отбое", text: "В 21:00: во сколько сегодня лечь по плану" },
];

export function NotifyCard({ publicKey, prefs, devices }: { publicKey: string | null; prefs: NotifyPrefs; devices: number }) {
  const router = useRouter();
  const [support, setSupport] = useState<Support>("checking");
  const [permission, setPermission] = useState<NotificationPermission>("default");
  const [subscribed, setSubscribed] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [state, setState] = useState<FormState>({});
  const [pending, start] = useTransition();
  const [local, setLocal] = useState(prefs);

  useEffect(() => {
    let alive = true;
    (async () => {
      const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
      const standalone = window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
      const can = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
      let next: Support = can ? "ok" : ios && !standalone ? "ios-browser" : "unsupported";
      if (can && ios && !standalone) next = "ios-browser";
      if (!alive) return;
      setSupport(next);
      if (next !== "ok") return;
      setPermission(Notification.permission);
      const reg = await navigator.serviceWorker.getRegistration("/");
      const sub = await reg?.pushManager.getSubscription();
      if (alive) setSubscribed(Boolean(sub));
    })().catch(() => setSupport("unsupported"));
    return () => {
      alive = false;
    };
  }, []);

  async function enable() {
    if (!publicKey) return setState({ error: "Сервер ещё не готов к уведомлениям. Попробуйте через минуту." });
    setState({});
    setBusy("enable");
    try {
      const result = await Notification.requestPermission();
      setPermission(result);
      if (result !== "granted") {
        setState({ error: "Уведомления не разрешены. Как разрешить — ниже." });
        return;
      }
      const reg = await registration();
      await navigator.serviceWorker.ready;
      const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: toKey(publicKey) }));
      const res = await fetch("/api/push/subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...sub.toJSON(), device: deviceName() }),
      });
      if (!res.ok) throw new Error("save");
      setSubscribed(true);
      const test = await sendTestPush();
      setState(test.ok ? { ok: "Готово! Сейчас придёт тестовое уведомление." } : test);
      router.refresh();
    } catch {
      setState({ error: "Не получилось включить. Обновите страницу и попробуйте ещё раз." });
    } finally {
      setBusy(null);
    }
  }

  async function disable() {
    setBusy("disable");
    setState({});
    try {
      const reg = await navigator.serviceWorker.getRegistration("/");
      const sub = await reg?.pushManager.getSubscription();
      if (sub) {
        await fetch("/api/push/subscribe", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ endpoint: sub.endpoint }) });
        await sub.unsubscribe();
      }
      setSubscribed(false);
      setState({ ok: "Уведомления на этом устройстве выключены." });
      router.refresh();
    } finally {
      setBusy(null);
    }
  }

  const toggle = (kind: NotifyKind) => {
    const on = !local[kind];
    setLocal({ ...local, [kind]: on });
    start(async () => {
      const res = await setNotify(kind, on);
      if (res.error) {
        setLocal((l) => ({ ...l, [kind]: !on }));
        setState(res);
      }
    });
  };

  return (
    <div className="space-y-4">
      {support === "checking" && (
        <p className="flex items-center gap-2 text-sm text-ink-2">
          <Spinner /> Проверяю это устройство…
        </p>
      )}

      {support === "ios-browser" && (
        <div className="rounded-2xl border border-line bg-surface-2/60 p-3.5 text-sm">
          <p className="mb-2 font-semibold">На iPhone уведомления работают только из приложения на экране «Домой»:</p>
          <ol className="list-decimal space-y-1 pl-5 text-ink-2">
            <li>
              Откройте этот сайт в <b className="text-ink">Safari</b>.
            </li>
            <li>
              Нажмите кнопку <b className="text-ink">«Поделиться»</b> (квадрат со стрелкой вверх) внизу экрана.
            </li>
            <li>
              Пролистайте вниз и выберите <b className="text-ink">«На экран „Домой“»</b>, затем <b className="text-ink">«Добавить»</b>.
            </li>
            <li>Откройте приложение Health с новой иконки на экране телефона.</li>
            <li>
              Зайдите в <b className="text-ink">Настройки → Уведомления</b> и нажмите <b className="text-ink">«Включить уведомления»</b>, потом <b className="text-ink">«Разрешить»</b>.
            </li>
          </ol>
        </div>
      )}

      {support === "unsupported" && <Notice tone="warn">Этот браузер не умеет показывать уведомления. Откройте сайт в Chrome, Safari или Edge.</Notice>}

      {support === "ok" && (
        <>
          {permission === "denied" ? (
            <Notice tone="warn">
              Уведомления запрещены для этого сайта. На iPhone: <b>Настройки телефона → Уведомления → Health → Допуск уведомлений</b>. В Chrome: значок замка слева от адреса →{" "}
              <b>Уведомления → Разрешить</b>. Потом обновите страницу.
            </Notice>
          ) : subscribed ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-good/15 px-3 py-1.5 text-sm font-semibold text-good-ink">
                <Bell aria-hidden className="size-4" /> Включены на этом устройстве
              </span>
              <button
                type="button"
                disabled={busy != null}
                onClick={() =>
                  start(async () => {
                    setState(await sendTestPush());
                  })
                }
                className={clsx(buttonClass("secondary"), "min-h-10 px-3 text-sm")}
              >
                <Send aria-hidden className="size-4" /> Проверить
              </button>
              <button type="button" disabled={busy != null} onClick={disable} className={clsx(buttonClass("ghost"), "min-h-10 px-2 text-sm text-ink-2")}>
                {busy === "disable" ? <Spinner /> : <BellOff aria-hidden className="size-4" />} Выключить здесь
              </button>
            </div>
          ) : (
            <button type="button" disabled={busy != null} onClick={enable} className={clsx(buttonClass("primary"), "w-full sm:w-auto")}>
              {busy === "enable" ? <Spinner /> : <Bell aria-hidden className="size-4" />} Включить уведомления
            </button>
          )}
        </>
      )}

      {state.ok && <Notice tone="ok">{state.ok}</Notice>}
      {state.error && <Notice tone="error">{state.error}</Notice>}

      <div>
        <p className="mb-2 text-sm font-semibold">О чём сообщать</p>
        <ul className="divide-y divide-line rounded-2xl border border-line">
          {KINDS.map((k) => (
            <li key={k.kind}>
              <label className="flex cursor-pointer items-center gap-3 px-3.5 py-3">
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium">{k.title}</span>
                  <span className="block text-xs text-ink-2">{k.text}</span>
                </span>
                <input type="checkbox" className="peer sr-only" checked={local[k.kind]} disabled={pending} onChange={() => toggle(k.kind)} />
                <span
                  aria-hidden
                  className="relative h-7 w-12 shrink-0 rounded-full bg-white/[0.12] transition-colors peer-checked:bg-accent peer-focus-visible:ring-2 peer-focus-visible:ring-accent after:absolute after:left-1 after:top-1 after:size-5 after:rounded-full after:bg-white after:transition-transform peer-checked:after:translate-x-5"
                />
              </label>
            </li>
          ))}
        </ul>
        <p className="mt-2 text-xs text-ink-3">
          {devices > 0 ? `Уведомления включены на устройствах: ${devices}. ` : ""}Включать нужно на каждом телефоне и компьютере отдельно. Алкоголь, вес и еда в уведомлениях никогда не показываются.
        </p>
      </div>
    </div>
  );
}
