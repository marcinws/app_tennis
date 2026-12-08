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
    return context.redirect("/auth/signin?error=not_configured");
  }
  const { error } = await supabase.auth.signInWithPassword({ email, password });

  if (error) {
    // A fixed code instead of the auth-js message: an outage must not read as a wrong password.
    const code = authFailureCode(error, "sign_in");
    logAuthFailure("sign_in", code, error);
    return context.redirect(`/auth/signin?error=${code}`);
  }

  return context.redirect("/");
};
