import type { Metadata } from "next";

export const metadata: Metadata = { title: "Нет сети" };

export default function OfflinePage() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-3 px-6 text-center">
      <h1 className="text-xl font-semibold">Нет подключения к интернету</h1>
      <p className="text-ink-2">Данные загрузятся, как только сеть появится. Потяните экран вниз или откройте приложение снова.</p>
    </main>
  );
}
