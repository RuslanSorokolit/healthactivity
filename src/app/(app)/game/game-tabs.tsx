"use client";

import clsx from "clsx";
import Link from "next/link";
import { usePathname } from "next/navigation";

const TABS = [
  { href: "/game", label: "Обзор" },
  { href: "/game/league", label: "Рейтинг" },
  { href: "/game/awards", label: "Награды" },
] as const;

export function GameTabs() {
  const path = usePathname();
  return (
    <nav aria-label="Разделы игры" className="mb-4 grid grid-cols-3 rounded-xl border border-line bg-surface p-1">
      {TABS.map((t) => {
        const active = t.href === "/game" ? path === "/game" : path.startsWith(t.href);
        return (
          <Link
            key={t.href}
            href={t.href}
            aria-current={active ? "page" : undefined}
            className={clsx("rounded-lg py-1.5 text-center text-sm", active ? "bg-accent font-medium text-white" : "text-ink-2 hover:bg-surface-2")}
          >
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}
