import clsx from "clsx";

/** Button look shared by client buttons and server-rendered links. */
export function buttonClass(variant: "primary" | "secondary" | "danger" | "ghost" = "primary") {
  return clsx(
    "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-4 text-[15px] font-medium transition active:scale-[0.98] disabled:opacity-60",
    variant === "primary" && "bg-accent text-white",
    variant === "secondary" && "border border-line bg-surface text-ink",
    variant === "danger" && "border border-critical/40 bg-surface text-critical-ink",
    variant === "ghost" && "text-accent-ink",
  );
}
