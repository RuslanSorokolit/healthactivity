import type { Metadata } from "next";
import { StatusScreen } from "@/components/brand-mark";

export const metadata: Metadata = { title: "Нет сети" };

export default function OfflinePage() {
  return (
    <StatusScreen
      eyebrow="Нет сети"
      title="Нет подключения к интернету"
      text="Данные загрузятся, как только сеть появится. Потяните экран вниз или откройте приложение снова."
    />
  );
}
