import { HeartPulse } from "lucide-react";
import clsx from "clsx";
import type { ReactNode } from "react";

/** The app's logo tile: mint→cyan gradient with the heart-pulse glyph. */
export function BrandMark({ size = "lg", className }: { size?: "sm" | "lg"; className?: string }) {
  return (
    <span
      aria-hidden
      className={clsx(
        "flex shrink-0 items-center justify-center bg-[linear-gradient(135deg,var(--accent),var(--m-hrv))] text-on-accent",
        size === "lg" ? "size-14 rounded-2xl shadow-[0_12px_40px_-10px_var(--accent)]" : "size-9 rounded-xl shadow-[0_8px_24px_-10px_var(--accent)]",
        className,
      )}
    >
      <HeartPulse className={size === "lg" ? "size-7" : "size-[18px]"} strokeWidth={2.4} />
    </span>
  );
}

/** Centered full-screen message used by the 404, error and offline screens. */
export function StatusScreen({
  eyebrow,
  title,
  text,
  children,
}: {
  eyebrow?: string;
  title: string;
  text: string;
  children?: ReactNode;
}) {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-[440px] flex-col items-center justify-center px-6 pb-10 pt-[calc(env(safe-area-inset-top)+2rem)] text-center">
      <BrandMark />
      {eyebrow && <div className="mt-6 text-xs font-semibold uppercase tracking-[0.14em] text-ink-3">{eyebrow}</div>}
      <h1 className={clsx("text-2xl font-bold tracking-tight", eyebrow ? "mt-2" : "mt-6")}>{title}</h1>
      <p className="mt-2 text-[15px] leading-relaxed text-ink-2">{text}</p>
      {children && <div className="mt-7 flex w-full flex-col gap-2 sm:flex-row sm:justify-center">{children}</div>}
    </main>
  );
}
