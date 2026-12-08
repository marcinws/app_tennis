import type { APIRoute } from "astro";
import { logAuthFailure } from "@/lib/auth-log";
import { authFailureCode } from "@/lib/services/auth";
import { createClient } from "@/lib/supabase";

export const POST: APIRoute = async (context) => {
  const form = await context.request.formData();
  const email = form.get("email") as string;
  const password = form.get("password") as string;

  const supabase = createClient(context.request.headers, context.cookies);
  if (!supabase) {
    return context.redirect("/auth/signup?error=not_configured");
  }
  const { error } = await supabase.auth.signUp({ email, password });

  if (error) {
    // A failed confirmation email or a rate limit is an outage for the user, not their mistake.
    const code = authFailureCode(error, "sign_up");
    logAuthFailure("sign_up", code, error);
    return context.redirect(`/auth/signup?error=${code}`);
  }

  return context.redirect("/auth/confirm-email");
};
