import type { APIContext, MiddlewareNext } from "astro";
import { defineMiddleware } from "astro:middleware";
import { env } from "cloudflare:workers";
import { createClient } from "@/lib/supabase";
import { authDecision, classifyAuthError, type AuthOutcome } from "@/lib/services/auth";
import { withVersionHeader } from "@/lib/services/worker-version";

const PROTECTED_ROUTES = ["/players", "/api/players", "/matches", "/api/matches"];

// A short wait before the client retries; its sync queues already retry any 5xx with backoff.
const AUTH_RETRY_AFTER_SECONDS = "5";

// Sent instead of the sign-in redirect while Supabase Auth is unreachable, so a parent mid-match
// is not told the session expired and the sync queues resume on their own when Auth is back.
function authUnavailable(asJson: boolean) {
  if (asJson) {
    return new Response(JSON.stringify({ error: "auth_unavailable" }), {
      status: 503,
      headers: { "Content-Type": "application/json", "Retry-After": AUTH_RETRY_AFTER_SECONDS },
    });
  }
  return new Response("Logowanie jest chwilowo niedostępne. Spróbuj ponownie za chwilę.", {
    status: 503,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Retry-After": AUTH_RETRY_AFTER_SECONDS },
  });
}

async function handle(context: APIContext, next: MiddlewareNext): Promise<Response> {
  const supabase = createClient(context.request.headers, context.cookies);
  const { pathname } = context.url;
  const isProtected = PROTECTED_ROUTES.some((route) => pathname.startsWith(route));

  context.locals.user = null;
  let outcome: AuthOutcome = "signed_out";
  if (supabase) {
    const {
      data: { user },
      error,
    } = await supabase.auth.getUser();
    context.locals.user = user ?? null;

    outcome = classifyAuthError(error);
    if (outcome === "unavailable" && error) {
      // eslint-disable-next-line no-console -- no error tracker yet; the server log is the only place an Auth outage is visible
      console.error("Supabase Auth unavailable", {
        name: error.name,
        status: error.status ?? null,
        code: error.code ?? null,
        path: pathname,
        method: context.request.method,
      });
    } else if (outcome === "signed_out" && error && error.name !== "AuthSessionMissingError") {
      // A rejected or revoked token, not an anonymous visit: worth a trace, but the user is signed out.
      // eslint-disable-next-line no-console -- no error tracker yet; the server log is the only place this is visible
      console.warn("Supabase Auth rejected the session", {
        name: error.name,
        status: error.status ?? null,
        code: error.code ?? null,
        path: pathname,
      });
    }
  }

  const decision = authDecision({ outcome, pathname, isProtected, hasUser: context.locals.user !== null });
  if (decision === "unavailable_json" || decision === "unavailable_text") {
    return authUnavailable(decision === "unavailable_json");
  }
  if (decision === "redirect") {
    return context.redirect("/auth/signin");
  }
  return next();
}

// Cloudflare fills the version_metadata binding (wrangler.jsonc) with the id of the version serving this request.
function workerVersion(): string | undefined {
  return (env as { CF_VERSION_METADATA?: { id?: string } }).CF_VERSION_METADATA?.id;
}

export const onRequest = defineMiddleware(async (context, next) =>
  withVersionHeader(await handle(context, next), workerVersion()),
);
