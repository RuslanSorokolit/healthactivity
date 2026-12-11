/**
 * Plain-language text for Garmin sync problems.
 *
 * A sync stores its problems as short technical pieces ("summary: HTTP 504; sleep: HTTP 504",
 * "token: HTTP 500") in source_connections.last_error and sync_runs.stats.warnings. People see
 * them only through garminProblemText(), which also handles rows written before it existed.
 */

const SECTION_RU: Record<string, string> = {
  summary: "итоги дня (шаги, калории)",
  sleep: "сон",
  hrv: "вариабельность пульса (HRV)",
  body_battery: "Body Battery",
  activities: "тренировки",
  weight: "вес",
  vo2max: "VO2max",
  fitness_age: "фитнес-возраст",
};

/** Sections every Garmin sync reads; when all of them failed, nothing new came in. */
const CORE = ["summary", "sleep", "hrv"];

interface Piece {
  section: string;
  status: number | null;
}

function parse(raw: string): Piece[] | null {
  const parts = raw.split(/;\s*/).map((p) => p.trim()).filter(Boolean);
  if (!parts.length) return null;
  const pieces: Piece[] = [];
  for (const part of parts) {
    const m = /^([a-z_0-9]+):\s*(?:HTTP\s+(\d{1,3})|(.+))$/i.exec(part);
    if (!m) return null; // already a human sentence
    pieces.push({ section: m[1].toLowerCase(), status: m[2] != null ? Number(m[2]) : null });
  }
  return pieces;
}

/**
 * 0 = no answer at all (network, timeout); 5xx = Garmin's servers. A piece without a code is an
 * error in the app itself (for example data it could not read), so it is not Garmin's.
 */
function serverSide(status: number | null): boolean {
  return status != null && (status === 0 || status === 408 || status >= 500);
}

function list(names: string[]): string {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} и ${names[names.length - 1]}`;
}

const RETRY = "Приложение само попробует ещё раз позже (обычно в течение часа), ничего делать не нужно.";

/**
 * Turns stored problem pieces into a sentence for the person. Text that is not in the
 * technical format (for example the message about an expired key) is returned unchanged.
 */
export function garminProblemText(raw: string | null | undefined): string | null {
  if (!raw || !raw.trim()) return null;
  const pieces = parse(raw.trim());
  if (!pieces) return raw;

  if (pieces.some((p) => p.status === 429)) {
    return `Garmin попросил подождать: слишком много запросов. ${RETRY}`;
  }
  const failed = new Set(pieces.map((p) => p.section));
  const allServer = pieces.every((p) => serverSide(p.status));
  const nothingLoaded = failed.has("token") || CORE.every((s) => failed.has(s));

  if (nothingLoaded && allServer) {
    return `Сервер Garmin не ответил, новые данные не загрузились. Это сбой на стороне Garmin, не в приложении и не в часах. ${RETRY}`;
  }
  const names = [...failed].filter((s) => s !== "token").map((s) => SECTION_RU[s] ?? s);
  if (allServer) {
    return `Garmin не отдал: ${list(names)}. Остальное загрузилось. Это сбой на стороне Garmin, не в приложении. ${RETRY}`;
  }
  const codes = [...new Set(pieces.map((p) => p.status).filter((s): s is number => s != null))].join(", ");
  return `Не загрузилось: ${list(names)}${codes ? ` (код ${codes})` : ""}. Остальное на месте.`;
}

/** True when the problem is on Garmin's side and may pass by itself (worth an automatic retry). */
export function garminProblemIsTemporary(warnings: string[] | null | undefined): boolean {
  if (!warnings?.length) return false;
  const pieces = parse(warnings.join("; "));
  return Boolean(pieces?.some((p) => p.status === 429 || serverSide(p.status)));
}
