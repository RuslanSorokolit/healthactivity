import { PageHeader } from "@/components/ui";
import { GameTabs } from "./game-tabs";

export default function GameLayout({ children }: LayoutProps<"/game">) {
  return (
    <>
      <PageHeader title="Прогресс" subtitle="Очки за полезные привычки, награды и рейтинг с близкими" />
      <GameTabs />
      {children}
    </>
  );
}
