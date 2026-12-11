"use client";

/**
 * PREVIEW ONLY (not for production): three background ideas for Ruslan to compare.
 * The variant comes from localStorage "bg-preview": "aurora" | "photo" | "sections".
 *  - aurora: a soft living gradient whose colors follow today's readiness (good / ok / low).
 *  - photo: a pre-blurred, darkened picture only at the top of «Сегодня».
 *  - sections: the same header picture, but each section has its own.
 * Pictures are drawn by us (public/backgrounds/*.webp, 8–24 KB each), so there is nothing to license.
 */
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

type Variant = "aurora" | "photo" | "sections";

const SECTION_PHOTO: Record<string, string> = {
  "/": "gory-rassvet",
  "/food": "eda-svezhaya",
  "/focus": "more-vecher",
  "/trends": "nochnoe-nebo",
};

export function BackdropPreview() {
  const path = usePathname();
  const [variant, setVariant] = useState<Variant | null>(null);
  const [tone, setTone] = useState("none");

  useEffect(() => {
    const v = localStorage.getItem("bg-preview") as Variant | null;
    setVariant(v);
    if (v) document.documentElement.dataset.bgv = v;
  }, []);

  // Today's readiness tone is on the hero card (streamed in later), so watch the page for it.
  useEffect(() => {
    if (variant !== "aurora") return;
    const read = () => {
      const forced = localStorage.getItem("bg-tone");
      const el = document.querySelector<HTMLElement>("[data-readiness]");
      const t = forced ?? el?.dataset.readiness;
      if (t) setTone(t);
    };
    read();
    const mo = new MutationObserver(read);
    mo.observe(document.body, { childList: true, subtree: true });
    return () => mo.disconnect();
  }, [variant, path]);

  if (!variant) return null;
  if (variant === "aurora") {
    return (
      <div aria-hidden className="bg-aurora" data-tone={tone}>
        <span className="blob b1" />
        <span className="blob b2" />
        <span className="blob b3" />
      </div>
    );
  }
  const photo = variant === "photo" ? (path === "/" ? SECTION_PHOTO["/"] : null) : SECTION_PHOTO[path];
  if (!photo) return null;
  return (
    <div aria-hidden className="bg-photo" style={{ backgroundImage: `url(/backgrounds/${photo}.webp)` }} data-photo={photo}>
      <span className="shade" />
    </div>
  );
}
