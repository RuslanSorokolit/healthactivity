"use client";

import clsx from "clsx";
import Link from "next/link";
import { IconChip } from "@/components/ui";
import { usePathname } from "next/navigation";
import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import {
  Brain,
  ChartLine,
  ClipboardList,
  HeartPulse,
  Hourglass,
  LayoutGrid,
  Scale,
  Settings,
  Sparkles,
  Target,
  Trophy,
  Users,
  Utensils,
  type LucideIcon,
} from "lucide-react";

type Item = {
  href: string;
  label: string;
  icon: LucideIcon;
  /** Where the section sits on phones: its own tab, or in the «Ещё» sheet. */
  phone: "tab" | "more";
  /** One line under the name in the «Ещё» sheet. */
  hint?: string;
  color?: string;
  /** Pages without an item of their own that light this item up. */
  also?: string[];
};

// Laptop sidebar order. Phones show the "tab" items in the bottom bar plus «Ещё» with the rest.
const ITEMS: Item[] = [
  // «Цикл» opens from a card on «Сегодня» and from settings.
  { href: "/", label: "Сегодня", icon: HeartPulse, phone: "tab", also: ["/cycle"] },
  { href: "/plan", label: "План", icon: ClipboardList, phone: "tab" },
  { href: "/goals", label: "Цели", icon: Target, phone: "more", hint: "Цели своими словами и честный прогноз", color: "var(--accent)" },
  { href: "/focus", label: "Фокус", icon: Brain, phone: "more", hint: "Таймер, тест реакции, энергия", color: "var(--m-focus)" },
  { href: "/food", label: "Еда", icon: Utensils, phone: "tab" },
  { href: "/trends", label: "Тренды", icon: ChartLine, phone: "more", hint: "Как меняются сон, пульс и вес", color: "var(--m-hrv)" },
  { href: "/insights", label: "Итоги", icon: Sparkles, phone: "more", hint: "Итоги недели и как учатся советы", color: "var(--accent)" },
  { href: "/age", label: "Возраст тела", icon: Hourglass, phone: "more", hint: "Какому возрасту соответствует тело", color: "var(--m-battery)" },
  { href: "/body", label: "Вес", icon: Scale, phone: "more", hint: "Записать вес, цель, фото «до и после»", color: "var(--m-weight)" },
  { href: "/game", label: "Прогресс", icon: Trophy, phone: "tab" },
  { href: "/people", label: "Люди", icon: Users, phone: "tab" },
  { href: "/settings", label: "Настройки", icon: Settings, phone: "more", hint: "Часы, анкета, уведомления, фото", color: "var(--ink-2)" },
];

// The order of the «Ещё» sheet: the most used first.
const MORE_ORDER = ["/goals", "/trends", "/body", "/insights", "/age", "/focus", "/settings"];
const MORE = MORE_ORDER.map((href) => ITEMS.find((i) => i.href === href)!);
const TABS = ITEMS.filter((i) => i.phone === "tab");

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

/** Bottom tab bar on phones. The last tab, «Ещё», opens the sections that have no tab of their own. */
export function TabBar() {
  const path = usePathname();
  const isActive = useActive();
  const badge = usePeopleBadge();
  // The page the sheet was opened on: going to any other page closes it by itself.
  const [openOn, setOpenOn] = useState<string | null>(null);
  const open = openOn === path;
  const close = () => setOpenOn(null);
  const inMore = MORE.some((i) => isActive(i.href) || Boolean(i.also?.some(isActive)));

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenOn(null);
    };
    document.addEventListener("keydown", onKey);
    // The page under the sheet should not scroll while it is open.
    const root = document.documentElement;
    const before = root.style.overflow;
    root.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      root.style.overflow = before;
    };
  }, [open]);

  const tabClass = (active: boolean) =>
    clsx("flex min-h-[3.75rem] w-full flex-col items-center justify-center gap-1 text-[11px] font-semibold transition-colors", active ? "text-ink" : "text-ink-3");

  return (
    <>
      <MoreSheet open={open} onClose={close} isActive={isActive} />
      <nav
        aria-label="Разделы"
        className="glass fixed inset-x-0 bottom-0 z-20 border-t border-line pb-[env(safe-area-inset-bottom)] lg:hidden"
      >
        <ul className="mx-auto grid max-w-lg grid-cols-6">
          {TABS.map((item) => {
            const { href, label, icon: Icon } = item;
            const active = !open && (isActive(href) || Boolean(item.also?.some(isActive)));
            return (
              <li key={href}>
                <Link href={href} onClick={close} aria-current={active ? "page" : undefined} className={tabClass(active)}>
                  <span className="relative">
                    <Icon aria-hidden className={clsx("size-6", active && "text-accent")} strokeWidth={active ? 2.2 : 1.7} />
                    {href === "/people" && <Badge count={badge} className="absolute -right-2.5 -top-1" />}
                  </span>
                  {label}
                </Link>
              </li>
            );
          })}
          <li>
            <button
              type="button"
              aria-expanded={open}
              aria-controls="more-sheet"
              aria-current={!open && inMore ? "page" : undefined}
              onClick={() => setOpenOn(open ? null : path)}
              className={tabClass(open || inMore)}
            >
              <LayoutGrid aria-hidden className={clsx("size-6", (open || inMore) && "text-accent")} strokeWidth={open || inMore ? 2.2 : 1.7} />
              Ещё
            </button>
          </li>
        </ul>
      </nav>
    </>
  );
}

/** «Ещё» on phones: a panel above the tab bar with every section that has no tab. */
function MoreSheet({ open, onClose, isActive }: { open: boolean; onClose: () => void; isActive: (href: string) => boolean }) {
  return (
    <div className={clsx("fixed inset-0 z-[19] lg:hidden", !open && "pointer-events-none")} inert={!open}>
      <button
        type="button"
        aria-label="Закрыть"
        tabIndex={-1}
        onClick={onClose}
        className={clsx("absolute inset-0 bg-black/55 transition-opacity duration-200", open ? "opacity-100" : "opacity-0")}
      />
      <div
        id="more-sheet"
        role="dialog"
        aria-label="Другие разделы"
        className={clsx(
          "glass absolute inset-x-0 bottom-0 rounded-t-3xl border-t border-line-2 px-4 pb-[calc(env(safe-area-inset-bottom)+4.5rem)] pt-4 transition-[transform,opacity] duration-200 ease-out",
          open ? "translate-y-0 opacity-100" : "translate-y-8 opacity-0",
        )}
      >
        <p className="mx-auto max-w-lg px-1 text-xs font-bold uppercase tracking-[0.08em] text-ink-3">Другие разделы</p>
        <ul className="mx-auto mt-3 grid max-w-lg grid-cols-2 gap-2">
          {MORE.map(({ href, label, icon: Icon, hint, color }) => {
            const active = isActive(href);
            return (
              <li key={href}>
                <Link
                  href={href}
                  onClick={onClose}
                  aria-current={active ? "page" : undefined}
                  className={clsx(
                    "flex h-full flex-col gap-1.5 rounded-2xl border p-3 transition active:scale-[0.98]",
                    active ? "border-accent/40 bg-accent-wash" : "border-line bg-surface-2",
                  )}
                >
                  <span className="flex items-center gap-2.5">
                    <IconChip color={color ?? "var(--accent)"}>
                      <Icon />
                    </IconChip>
                    <span className="min-w-0 text-[15px] font-bold leading-tight">{label}</span>
                  </span>
                  {hint && <span className="block text-xs leading-snug text-ink-2">{hint}</span>}
                </Link>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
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
