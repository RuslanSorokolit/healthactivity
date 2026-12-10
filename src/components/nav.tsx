"use client";

import clsx from "clsx";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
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
      className="glass fixed inset-x-0 bottom-0 z-20 border-t border-line pb-[env(safe-area-inset-bottom)] lg:hidden"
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
                  "flex min-h-[3.75rem] flex-col items-center justify-center gap-1 text-[11px] font-semibold transition-colors",
                  active ? "text-ink" : "text-ink-3",
                )}
              >
                <Icon aria-hidden className={clsx("size-6", active && "text-accent")} strokeWidth={active ? 2.2 : 1.7} />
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
  return (
    <nav aria-label="Разделы" className="sticky top-0 hidden h-dvh w-[248px] shrink-0 flex-col border-r border-line bg-page/60 px-4 pb-5 pt-7 lg:flex">
      <Link href="/" className="mb-7 flex items-center gap-2.5 px-3">
        <span aria-hidden className="flex size-8 items-center justify-center rounded-[10px] bg-[linear-gradient(135deg,var(--accent),var(--m-hrv))] text-on-accent">
          <HeartPulse className="size-[18px]" strokeWidth={2.4} />
        </span>
        <span className="text-[17px] font-bold tracking-tight">Health</span>
      </Link>
      <div className="flex flex-col gap-0.5">
        {ITEMS.map(({ href, label, icon: Icon }) => {
          const active = isActive(href);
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
            </Link>
          );
        })}
      </div>
      {footer && <div className="mt-auto">{footer}</div>}
    </nav>
  );
}
