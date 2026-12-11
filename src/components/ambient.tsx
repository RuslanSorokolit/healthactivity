import { requireUser } from "@/lib/auth";
import { readinessLabel } from "@/lib/metrics/readiness";

type Tone = "good" | "ok" | "low";

/** The colored light itself (styles in globals.css, «Ambient light»). */
export function AmbientLight({ tone }: { tone: Tone }) {
  return (
    <div aria-hidden className="ambient" data-tone={tone}>
      <span className="ambient-blob a1" />
      <span className="ambient-blob a2" />
      <span className="ambient-blob a3" />
    </div>
  );
}

/**
 * Behind every screen: soft light in the color of today's readiness (green, amber or calm blue).
 * Until today has a score, nothing is drawn and the plain page glow stays.
 */
export async function Ambient() {
  const { supabase, userId, today } = await requireUser();
  const { data } = await supabase.from("daily_scores").select("readiness").eq("user_id", userId).eq("date", today).maybeSingle();
  const { tone } = readinessLabel(data?.readiness ?? null);
  return tone === "none" ? null : <AmbientLight tone={tone} />;
}
