"use client";

import clsx from "clsx";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Brain, ChartLine, ClipboardList, HeartPulse, Scale, Settings, Trophy, Utensils } from "lucide-react";

const ITEMS = [
  // On phones "Фокус" opens from the focus section of "Сегодня", so that tab lights up there.
  { href: "/", label: "Сегодня", icon: HeartPulse, tab: true, also: "/focus" },
  // On phones "Вес" opens from the plan (the weight goal card), so "План" lights up there too.
  { href: "/plan", label: "План", icon: ClipboardList, tab: true, also: "/body" },
  { href: "/focus", label: "Фокус", icon: Brain, tab: false },
  { href: "/food", label: "Еда", icon: Utensils, tab: true },
  { href: "/trends", label: "Тренды", icon: ChartLine, tab: true },
  { href: "/body", label: "Вес", icon: Scale, tab: false },
  { href: "/game", label: "Прогресс", icon: Trophy, tab: true },
  // On phones settings open from the gear on "Сегодня".
  { href: "/settings", label: "Настройки", icon: Settings, tab: false },
] as const;

function useActive() {
  const path = usePathname();
  return (href: string) => (href === "/" ? path === "/" : path === href || path.startsWith(`${href}/`));
}

/** Bottom tab bar on phones. */
export function TabBar() {
  const isActive = useActive();
  return (
    <nav
      aria-label="Разделы"
      className="fixed inset-x-0 pb-[env(safe-area-inset-bottom)] bottom-0 z-20 border-t border-line bg-surface/90 backdrop-blur-md lg:hidden"
    >
      <ul className="mx-auto grid max-w-lg grid-cols-5">
        {ITEMS.filter((i) => i.tab).map((item) => {
          const { href, label, icon: Icon } = item;
          const active = isActive(href) || ("also" in item && isActive(item.also));
          return (
            <li key={href}>
              <Link
                href={href}
                aria-current={active ? "page" : undefined}
                className={clsx(
                  "flex min-h-14 flex-col items-center justify-center gap-0.5 text-[11px]",
                  active ? "text-accent-ink" : "text-ink-2",
                )}
              >
                <Icon aria-hidden className="size-6" strokeWidth={active ? 2.25 : 1.75} />
                {label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** Sidebar on laptops and tablets in landscape. */
export function SideNav() {
  const isActive = useActive();
  return (
    <nav aria-label="Разделы" className="sticky top-0 hidden h-dvh w-56 shrink-0 flex-col gap-1 border-r border-line px-3 py-6 lg:flex">
      <div className="mb-6 flex items-center gap-2 px-2">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/icons/icon-192.png" alt="" width={28} height={28} className="rounded-lg" />
        <span className="font-semibold">Health</span>
      </div>
      {ITEMS.map(({ href, label, icon: Icon }) => {
        const active = isActive(href);
        return (
          <Link
            key={href}
            href={href}
            aria-current={active ? "page" : undefined}
            className={clsx(
              "flex items-center gap-3 rounded-xl px-3 py-2 text-[15px]",
              active ? "bg-accent-wash font-medium text-accent-ink" : "text-ink-2 hover:bg-surface-2",
            )}
          >
            <Icon aria-hidden className="size-5" />
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
