import type { APIRoute } from "astro";
import { logSignOutFailure } from "@/lib/auth-log";
import { createClient } from "@/lib/supabase";

export const POST: APIRoute = async (context) => {
  const supabase = createClient(context.request.headers, context.cookies);
  if (supabase) {
    // During an Auth outage auth-js may keep the session cookies, or skip revoking the refresh token.
    const { error } = await supabase.auth.signOut();
    if (error) {
      logSignOutFailure(error);
    }
  }
  return context.redirect("/");
};
