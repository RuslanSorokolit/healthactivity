import clsx from "clsx";
import type { CSSProperties, ReactNode } from "react";
import { CircleAlert, CircleCheck, Info, TriangleAlert } from "lucide-react";
import { SlowLoadHint } from "./app-recovery";

export function Card({
  children,
  className,
  title,
  action,
  eyebrow,
}: {
  children: ReactNode;
  className?: string;
  title?: ReactNode;
  action?: ReactNode;
  /** Small colored label above the title, e.g. an icon and a section name. */
  eyebrow?: ReactNode;
}) {
  return (
    <section className={clsx("card rounded-3xl p-4 sm:p-5 lg:p-6", className)}>
      {(title || action || eyebrow) && (
        <div className="mb-3.5 flex items-start justify-between gap-3">
          <div className="min-w-0">
            {eyebrow && <div className="mb-1 flex items-center gap-1.5 text-xs font-bold uppercase tracking-[0.08em] text-accent-ink">{eyebrow}</div>}
            {title ? <h2 className="text-[17px] font-bold leading-snug tracking-tight">{title}</h2> : null}
          </div>
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

export function PageHeader({
  title,
  subtitle,
  action,
  eyebrow,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  action?: ReactNode;
  /** Small line above the title, such as the date. */
  eyebrow?: ReactNode;
}) {
  return (
    <header className="mb-4 flex items-start justify-between gap-3 lg:mb-6 lg:items-center">
      <div className="min-w-0">
        {eyebrow && <div className="mb-1 text-[13px] font-medium text-ink-head lg:text-sm">{eyebrow}</div>}
        <h1 className="text-[24px] font-bold leading-tight tracking-tight sm:text-[28px] lg:text-[34px]">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-ink-head lg:text-[15px]">{subtitle}</p>}
      </div>
      {action}
    </header>
  );
}

/** Two columns on laptops (main + narrower side), one stack on phones: main first, then side. */
export function Split({
  children,
  aside,
  className,
  asideFirst = false,
  sticky = false,
}: {
  children: ReactNode;
  aside: ReactNode;
  className?: string;
  /** On phones show the side column before the main one (e.g. day totals above the list). */
  asideFirst?: boolean;
  /** Keep the side column in view while the main one scrolls (laptops). */
  sticky?: boolean;
}) {
  return (
    <div className={clsx("grid items-start gap-4 lg:grid-cols-[minmax(0,1.55fr)_minmax(320px,1fr)] lg:gap-5", className)}>
      <div className="min-w-0 space-y-4 lg:space-y-5">{children}</div>
      <div className={clsx("min-w-0 space-y-4 lg:space-y-5", asideFirst && "order-first lg:order-none", sticky && "lg:sticky lg:top-6")}>{aside}</div>
    </div>
  );
}

/**
 * Like Split, but each card names its laptop column (picked by lib/layout/balance.ts so both columns
 * end about level). Two columns start at xl (1280 px): below that, with the sidebar on, the wide
 * column would be too narrow for a card with four sections. Narrower screens get one stack in the
 * order of `items`, whatever the columns: the column boxes are `display: contents` there and every
 * card carries its place as a flex `order`.
 */
export function BalancedColumns({ items }: { items: { key: string; node: ReactNode; column: "main" | "side" }[] }) {
  const cells = (column: "main" | "side") =>
    items.flatMap((it, i) =>
      it.column === column
        ? [
            <div key={it.key} className="min-w-0" style={{ order: i }}>
              {it.node}
            </div>,
          ]
        : [],
    );
  return (
    <div className="flex flex-col gap-4 lg:gap-5 xl:grid xl:grid-cols-[minmax(0,1.55fr)_minmax(320px,1fr)] xl:items-start">
      <div className="contents xl:flex xl:min-w-0 xl:flex-col xl:gap-5">{cells("main")}</div>
      <div className="contents xl:flex xl:min-w-0 xl:flex-col xl:gap-5">{cells("side")}</div>
    </div>
  );
}

/** A small rounded square with an icon in a metric's color (sleep, heart, food…). */
export function IconChip({ color, children, size = "md", className }: { color: string; children: ReactNode; size?: "sm" | "md" | "lg"; className?: string }) {
  return (
    <span
      aria-hidden
      className={clsx(
        "inline-flex shrink-0 items-center justify-center",
        size === "sm" && "size-6 rounded-lg [&>svg]:size-3.5",
        size === "md" && "size-7 rounded-[10px] [&>svg]:size-4",
        size === "lg" && "size-10 rounded-xl [&>svg]:size-5",
        className,
      )}
      style={{ color, background: `color-mix(in srgb, ${color} 15%, transparent)` } as CSSProperties}
    >
      {children}
    </span>
  );
}

const NOTICE = {
  info: { Icon: Info, color: "var(--m-focus)" },
  warn: { Icon: TriangleAlert, color: "var(--warning)" },
  error: { Icon: CircleAlert, color: "var(--critical)" },
  ok: { Icon: CircleCheck, color: "var(--good)" },
} as const;

export function Notice({ tone = "info", children }: { tone?: "info" | "warn" | "error" | "ok"; children: ReactNode }) {
  const { Icon, color } = NOTICE[tone];
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className="flex gap-2.5 rounded-2xl border px-3.5 py-3 text-sm leading-relaxed"
      style={{ borderColor: `color-mix(in srgb, ${color} 30%, transparent)`, background: `color-mix(in srgb, ${color} 9%, transparent)` }}
    >
      <Icon aria-hidden className="mt-0.5 size-4 shrink-0" style={{ color }} />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

export function Stat({ label, value, unit, hint, color }: { label: string; value: ReactNode; unit?: string; hint?: ReactNode; color?: string }) {
  return (
    <div className="min-w-0 rounded-2xl border border-line bg-surface-2 px-3.5 py-3">
      {/* Labels wrap instead of being cut on narrow phones. */}
      <div className="flex items-start gap-1.5 text-xs font-medium leading-snug text-ink-2">
        {color && <span aria-hidden className="mt-[5px] size-1.5 shrink-0 rounded-full" style={{ background: color }} />}
        <span className="min-w-0 break-words">{label}</span>
      </div>
      <div className="tabular mt-1 text-xl font-bold leading-tight tracking-tight">
        {value}
        {unit && <span className="ml-1 text-sm font-medium text-ink-2">{unit}</span>}
      </div>
      {hint && <div className="mt-0.5 text-xs leading-snug text-ink-2">{hint}</div>}
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={clsx("animate-pulse rounded-3xl bg-surface-2", className)} />;
}

export function PageSkeleton() {
  return (
    <div className="space-y-4 lg:space-y-5" aria-busy="true" aria-label="Загрузка">
      <SlowLoadHint />
      <Skeleton className="h-16 w-2/3 max-w-md" />
      <Skeleton className="h-56" />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.55fr)_minmax(320px,1fr)] lg:gap-5">
        <Skeleton className="h-72" />
        <Skeleton className="h-72" />
      </div>
    </div>
  );
}
