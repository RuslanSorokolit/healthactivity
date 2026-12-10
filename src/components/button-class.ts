import clsx from "clsx";

/** Button look shared by client buttons and server-rendered links. */
export function buttonClass(variant: "primary" | "secondary" | "danger" | "ghost" = "primary") {
  return clsx(
    "inline-flex min-h-11 items-center justify-center gap-2 rounded-2xl px-4 text-[15px] font-semibold transition active:scale-[0.98] disabled:opacity-60",
    variant === "primary" && "bg-accent text-on-accent shadow-[0_8px_24px_-12px_var(--accent)] hover:brightness-110",
    variant === "secondary" && "border border-line-2 bg-surface-2 text-ink hover:bg-surface-3",
    variant === "danger" && "border border-critical/40 bg-critical/10 text-critical-ink hover:bg-critical/15",
    variant === "ghost" && "text-accent-ink hover:opacity-80",
  );
}
