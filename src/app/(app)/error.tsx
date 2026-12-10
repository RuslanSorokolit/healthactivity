"use client";

import Link from "next/link";
import { useEffect } from "react";
import { RotateCw } from "lucide-react";
import { buttonClass } from "@/components/button-class";
import { BrandMark } from "@/components/brand-mark";

export default function AppError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <div className="flex min-h-[60dvh] flex-col items-center justify-center text-center">
      <BrandMark />
      <h1 className="mt-6 text-2xl font-bold tracking-tight">Не получилось загрузить экран</h1>
      <p className="mt-2 max-w-[420px] text-[15px] leading-relaxed text-ink-2">
        Скорее всего, это временный сбой связи. Ваши данные в порядке. Попробуйте ещё раз через пару секунд.
      </p>
      <div className="mt-7 flex w-full max-w-[420px] flex-col gap-2 sm:flex-row sm:justify-center">
        <button type="button" onClick={() => retry()} className={buttonClass("primary")}>
          <RotateCw className="size-4" strokeWidth={2.4} />
          Попробовать снова
        </button>
        <Link href="/" className={buttonClass("secondary")}>
          На главный экран
        </Link>
      </div>
    </div>
  );
}
