"use client";

import clsx from "clsx";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useSyncExternalStore, type ReactNode } from "react";
import { Brain, ChartLine, ClipboardList, HeartPulse, Hourglass, Scale, Settings, Sparkles, Trophy, Users, Utensils } from "lucide-react";

const ITEMS: Array<{ href: string; label: string; icon: typeof HeartPulse; tab: boolean; also?: string[] }> = [
  // On phones "Фокус" and "Цикл" open from "Сегодня", so that tab lights up there.
  { href: "/", label: "Сегодня", icon: HeartPulse, tab: true, also: ["/focus", "/cycle"] },
  // On phones "Вес" opens from the plan (the weight goal card), so "План" lights up there too.
  { href: "/plan", label: "План", icon: ClipboardList, tab: true, also: ["/body"] },
  { href: "/focus", label: "Фокус", icon: Brain, tab: false },
  { href: "/food", label: "Еда", icon: Utensils, tab: true },
  // "Итоги" and «Возраст тела» open from «Сегодня» and «Тренды» on phones.
  { href: "/trends", label: "Тренды", icon: ChartLine, tab: true, also: ["/insights", "/age"] },
  { href: "/insights", label: "Итоги", icon: Sparkles, tab: false },
  { href: "/age", label: "Возраст тела", icon: Hourglass, tab: false },
  { href: "/body", label: "Вес", icon: Scale, tab: false },
  { href: "/game", label: "Прогресс", icon: Trophy, tab: true },
  { href: "/people", label: "Люди", icon: Users, tab: true },
  // On phones settings open from the gear on "Сегодня".
  { href: "/settings", label: "Настройки", icon: Settings, tab: false },
];

const badge = { value: 0, at: 0, loading: false, listeners: new Set<() => void>() };

function subscribeBadge(cb: () => void) {
  badge.listeners.add(cb);
  return () => void badge.listeners.delete(cb);
}

/**
 * Challenges waiting for an answer or a vote, shown as a dot on «Люди». Checked when the app
 * opens, on every visit to /people and at most once a minute while moving between pages.
 */
function usePeopleBadge(): number {
  const path = usePathname();
  const count = useSyncExternalStore(subscribeBadge, () => badge.value, () => 0);
  useEffect(() => {
    if (badge.loading) return;
    if (Date.now() - badge.at < 60_000 && !path.startsWith("/people")) return;
    badge.at = Date.now();
    badge.loading = true;
    fetch("/api/people/badge", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { count?: number } | null) => {
        badge.value = Number(d?.count ?? 0) || 0;
        badge.listeners.forEach((cb) => cb());
      })
      .catch(() => {})
      .finally(() => {
        badge.loading = false;
      });
  }, [path]);
  return count;
}

function Badge({ count, className }: { count: number; className?: string }) {
  if (count <= 0) return null;
  return (
    <span
      aria-label={`ждут ответа: ${count}`}
      className={clsx("inline-flex min-w-4 items-center justify-center rounded-full bg-critical px-1 text-[10px] font-bold leading-4 text-page", className)}
    >
      {count > 9 ? "9+" : count}
    </span>
  );
}

function useActive() {
  const path = usePathname();
  return (href: string) => (href === "/" ? path === "/" : path === href || path.startsWith(`${href}/`));
}

/** Bottom tab bar on phones. */
export function TabBar() {
  const isActive = useActive();
  const badge = usePeopleBadge();
  return (
    <nav
      aria-label="Разделы"
      className="glass fixed inset-x-0 bottom-0 z-20 border-t border-line pb-[env(safe-area-inset-bottom)] lg:hidden"
    >
      <ul className="mx-auto grid max-w-lg grid-cols-6">
        {ITEMS.filter((i) => i.tab).map((item) => {
          const { href, label, icon: Icon } = item;
          const active = isActive(href) || Boolean(item.also?.some(isActive));
          return (
            <li key={href}>
              <Link
                href={href}
                aria-current={active ? "page" : undefined}
                className={clsx(
                  "flex min-h-[3.75rem] flex-col items-center justify-center gap-1 text-[11px] font-semibold transition-colors",
                  active ? "text-ink" : "text-ink-3",
                )}
              >
                <span className="relative">
                  <Icon aria-hidden className={clsx("size-6", active && "text-accent")} strokeWidth={active ? 2.2 : 1.7} />
                  {href === "/people" && <Badge count={badge} className="absolute -right-2.5 -top-1" />}
                </span>
                {label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** Sidebar on laptops and tablets in landscape. `footer` shows who is signed in. */
export function SideNav({ footer }: { footer?: ReactNode }) {
  const isActive = useActive();
  const badge = usePeopleBadge();
  return (
    <nav aria-label="Разделы" className="sticky top-0 hidden h-dvh w-[248px] shrink-0 flex-col border-r border-line bg-page/60 px-4 pb-5 pt-7 lg:flex">
      <Link href="/" className="mb-7 flex items-center gap-2.5 px-3">
        <span aria-hidden className="flex size-8 items-center justify-center rounded-[10px] bg-[linear-gradient(135deg,var(--accent),var(--m-hrv))] text-on-accent">
          <HeartPulse className="size-[18px]" strokeWidth={2.4} />
        </span>
        <span className="text-[17px] font-bold tracking-tight">Health</span>
      </Link>
      <div className="flex flex-col gap-0.5">
        {ITEMS.map(({ href, label, icon: Icon, also }) => {
          // A page without its own item lights up the section it opens from.
          const active = isActive(href) || (!ITEMS.some((i) => isActive(i.href)) && Boolean(also?.some(isActive)));
          return (
            <Link
              key={href}
              href={href}
              aria-current={active ? "page" : undefined}
              className={clsx(
                "flex items-center gap-3 rounded-xl px-3 py-2.5 text-[15px] font-medium transition-colors",
                active ? "bg-white/[0.07] text-ink" : "text-ink-2 hover:bg-white/[0.04] hover:text-ink",
              )}
            >
              <Icon aria-hidden className={clsx("size-5", active && "text-accent")} strokeWidth={active ? 2.2 : 1.8} />
              {label}
              {href === "/people" && <Badge count={badge} className="ml-auto" />}
            </Link>
          );
        })}
      </div>
      {footer && <div className="mt-auto">{footer}</div>}
    </nav>
  );
}
