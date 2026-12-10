import { createClient } from "@/lib/supabase/server";
import { PHOTO_BUCKET, PHOTO_PATH_RE } from "@/lib/photos";

/**
 * Serves a stored photo with the viewer's own session, so storage policies decide access:
 * the owner sees everything, group mates see avatars and shared workout photos.
 * Every stored path is unique and never rewritten, so the browser may keep it forever.
 */
export async function GET(request: Request) {
  const path = new URL(request.url).searchParams.get("p") ?? "";
  if (!PHOTO_PATH_RE.test(path)) return notFound();

  const supabase = await createClient();
  const { data, error } = await supabase.storage.from(PHOTO_BUCKET).download(path);
  if (error || !data) return notFound();

  return new Response(data.stream(), {
    headers: {
      "Content-Type": "image/jpeg",
      "Content-Length": String(data.size),
      "Cache-Control": "private, max-age=31536000, immutable",
    },
  });
}

function notFound() {
  return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
}
