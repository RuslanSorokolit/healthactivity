import type { Metadata } from "next";
import { Card, PageHeader } from "@/components/ui";

export const metadata: Metadata = { title: "Вес" };

export default function BodyPage() {
  return (
    <>
      <PageHeader title="Вес" />
      <Card>
        <p className="text-sm text-ink-2">Вес и цель появятся здесь в ближайшем обновлении.</p>
      </Card>
    </>
  );
}
