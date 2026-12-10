export default function AuthLayout({ children }: LayoutProps<"/">) {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-sm flex-col justify-center px-5 pb-10 pt-[calc(env(safe-area-inset-top)+2.5rem)]">
      <div className="mb-8 flex items-center gap-3">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/icons/icon-192.png" alt="" width={44} height={44} className="rounded-xl" />
        <div>
          <div className="text-lg font-semibold leading-tight">Health</div>
          <div className="text-sm text-ink-2">Готовность, сон, тренировки и питание</div>
        </div>
      </div>
      {children}
    </main>
  );
}
