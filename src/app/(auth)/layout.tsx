import { HeartPulse } from "lucide-react";

export default function AuthLayout({ children }: LayoutProps<"/">) {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-[420px] flex-col justify-center px-5 pb-10 pt-[calc(env(safe-area-inset-top)+2.5rem)]">
      <div className="mb-7 flex flex-col items-center text-center">
        <span aria-hidden className="flex size-14 items-center justify-center rounded-2xl bg-[linear-gradient(135deg,var(--accent),var(--m-hrv))] text-on-accent shadow-[0_12px_40px_-10px_var(--accent)]">
          <HeartPulse className="size-7" strokeWidth={2.4} />
        </span>
        <div className="mt-4 text-2xl font-bold tracking-tight">Health</div>
        <div className="mt-1 text-sm text-ink-2">Готовность, сон, тренировки и питание</div>
      </div>
      <div className="card rounded-[28px] p-5 sm:p-7">{children}</div>
    </main>
  );
}
