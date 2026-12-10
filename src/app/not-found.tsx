import type { Metadata } from "next";
import Link from "next/link";
import { StatusScreen } from "@/components/brand-mark";
import { buttonClass } from "@/components/button-class";

export const metadata: Metadata = { title: "Страница не найдена" };

export default function NotFound() {
  return (
    <StatusScreen eyebrow="Ошибка 404" title="Такой страницы нет" text="Возможно, ссылка устарела или в ней опечатка. Вернитесь на главный экран, там всё на месте.">
      <Link href="/" className={buttonClass("primary")}>
        На главный экран
      </Link>
    </StatusScreen>
  );
}
