import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

const PUBLIC_PATHS = ["/login", "/invite", "/signup", "/reset", "/offline"];

export async function updateSession(request: NextRequest) {
  let supabaseResponse = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet, headers) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          supabaseResponse = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options),
          );
          Object.entries(headers ?? {}).forEach(([key, value]) =>
            supabaseResponse.headers.set(key, value),
          );
        },
      },
    },
  );

  // Do not run code between createServerClient and getClaims().
  const { data } = await supabase.auth.getClaims();
  const user = data?.claims;

  const path = request.nextUrl.pathname;
  const isPublic = PUBLIC_PATHS.some((p) => path === p || path.startsWith(`${p}/`));

  // Someone already signed in who opens a group sign-up link just joins the group.
  const inviteGroup = user && path === "/invite" ? request.nextUrl.searchParams.get("group") : null;
  if (inviteGroup) {
    const url = request.nextUrl.clone();
    url.pathname = "/join";
    url.search = `?code=${encodeURIComponent(inviteGroup)}`;
    return NextResponse.redirect(url);
  }

  if (!user && !isPublic) {
    const url = request.nextUrl.clone();
    // A group link opened by someone without an account goes to sign-up for that group.
    const groupCode = path === "/join" ? request.nextUrl.searchParams.get("code") : null;
    if (groupCode) {
      url.pathname = "/invite";
      url.search = `?group=${encodeURIComponent(groupCode)}`;
    } else {
      url.pathname = "/login";
      url.search = path === "/" ? "" : `?next=${encodeURIComponent(path + request.nextUrl.search)}`;
    }
    return NextResponse.redirect(url);
  }

  return supabaseResponse;
}
