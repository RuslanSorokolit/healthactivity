import type { Metadata } from "next";
import { Card, PageHeader } from "@/components/ui";

export const metadata: Metadata = { title: "Тренды" };

export default function TrendsPage() {
  return (
    <>
      <PageHeader title="Тренды" />
      <Card>
        <p className="text-sm text-ink-2">Графики за 7, 28 и 90 дней появятся здесь в ближайшем обновлении.</p>
      </Card>
    </>
  );
}
