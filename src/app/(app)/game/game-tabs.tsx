"use client";

import clsx from "clsx";
import Link from "next/link";
import { usePathname } from "next/navigation";

const TABS = [
  { href: "/game", label: "Обзор" },
  { href: "/game/season", label: "Сезон" },
  { href: "/game/league", label: "Рейтинг" },
  { href: "/game/awards", label: "Награды" },
] as const;

export function GameTabs() {
  const path = usePathname();
  return (
    <nav aria-label="Разделы игры" className="mb-4 grid grid-cols-4 rounded-2xl border border-line bg-surface-2 p-1 lg:mb-5 lg:max-w-md">
      {TABS.map((t) => {
        const active = t.href === "/game" ? path === "/game" : path.startsWith(t.href);
        return (
          <Link
            key={t.href}
            href={t.href}
            aria-current={active ? "page" : undefined}
            className={clsx("rounded-xl py-2 text-center text-sm font-semibold transition-colors", active ? "bg-white/[0.1] text-ink" : "text-ink-2 hover:text-ink")}
          >
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}
