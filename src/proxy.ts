import { type NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/proxy";

export async function proxy(request: NextRequest) {
  return await updateSession(request);
}

export const config = {
  matcher: [
    // Everything except static assets, PWA files, the cron endpoint, the Apple Health upload
    // endpoint, the Garmin token relay (all check their own secrets) and the shortcut file
    // (Safari opens it without the PWA's sign-in).
    "/((?!_next/static|_next/image|api/sync/run|api/ingest/|api/garmin/|shortcuts/|favicon.ico|manifest.webmanifest|sw.js|icons/|apple-touch-icon.png|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)",
  ],
};
