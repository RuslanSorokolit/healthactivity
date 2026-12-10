import type { Metadata } from "next";
import { Card, PageHeader } from "@/components/ui";

export const metadata: Metadata = { title: "Еда" };

export default function FoodPage() {
  return (
    <>
      <PageHeader title="Еда" />
      <Card>
        <p className="text-sm text-ink-2">Фото-дневник питания появится здесь в ближайшем обновлении.</p>
      </Card>
    </>
  );
}
