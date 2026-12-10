import { BrandMark } from "@/components/brand-mark";

export default function AuthLayout({ children }: LayoutProps<"/">) {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-[420px] flex-col justify-center px-5 pb-10 pt-[calc(env(safe-area-inset-top)+2.5rem)]">
      <div className="mb-7 flex flex-col items-center text-center">
        <BrandMark />
        <div className="mt-4 text-2xl font-bold tracking-tight">Health</div>
        <div className="mt-1 text-sm text-ink-2">Готовность, сон, тренировки и питание</div>
      </div>
      <div className="card rounded-[28px] p-5 sm:p-7">{children}</div>
    </main>
  );
}
