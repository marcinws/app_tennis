export type AuthOutcome = "ok" | "signed_out" | "unavailable";

// Tells a signed-out user apart from Supabase Auth being unreachable, from the shape of the
// AuthError that auth-js getUser() returns (it never throws for these). Only a 4xx other than
// a rate limit proves the session itself is bad; anything else is an outage the client should retry.
export function classifyAuthError(error: { name: string; status?: number } | null): AuthOutcome {
  if (error === null) {
    return "ok";
  }
  // auth-js uses it for network failures (status 0) and Supabase 5xx/52x responses.
  if (error.name === "AuthRetryableFetchError") {
    return "unavailable";
  }
  const { status } = error;
  if (status === undefined || status === 0 || status === 429 || status >= 500) {
    return "unavailable";
  }
  return "signed_out";
}

export type AuthDecision = "next" | "redirect" | "unavailable_json" | "unavailable_text";

// What the middleware does with a request, once the Auth outcome is known. An outage on a protected
// route answers 503 (JSON for the API, so the sync queues read the code and retry); an outage on a
// public route carries on as anonymous; only a real sign-out is redirected to the sign-in page.
export function authDecision({
  outcome,
  pathname,
  isProtected,
  hasUser,
}: {
  outcome: AuthOutcome;
  pathname: string;
  isProtected: boolean;
  hasUser: boolean;
}): AuthDecision {
  if (!isProtected) {
    return "next";
  }
  if (outcome === "unavailable") {
    return pathname.startsWith("/api/") ? "unavailable_json" : "unavailable_text";
  }
  return hasUser ? "next" : "redirect";
}

// Error codes travel in the `?error=` query of the sign-in and sign-up pages; the page shows only these
// fixed messages, so a crafted link cannot put its own text there and logs can group by code.
export const AUTH_ERROR_MESSAGES = {
  invalid_credentials: "Invalid email or password.",
  email_not_confirmed: "Confirm your email address before signing in.",
  user_already_exists: "An account with this email already exists.",
  weak_password: "Choose a stronger password.",
  auth_unavailable: "Sign-in is temporarily unavailable. Please try again in a moment.",
  sign_in_failed: "Could not sign in. Please try again.",
  sign_up_failed: "Could not create the account. Please try again.",
  not_configured: "Supabase is not configured.",
} as const;

export type AuthErrorCode = keyof typeof AUTH_ERROR_MESSAGES;
export type AuthStep = "sign_in" | "sign_up";

// Rejections a user can cause and fix themselves: shown as such, and not worth a warning in the log.
export const EXPECTED_AUTH_REJECTIONS: readonly AuthErrorCode[] = [
  "invalid_credentials",
  "user_already_exists",
  "weak_password",
];

const STEP_CODES: Record<AuthStep, readonly AuthErrorCode[]> = {
  sign_in: ["invalid_credentials", "email_not_confirmed"],
  sign_up: ["user_already_exists", "weak_password"],
};

// The code for an auth-js error from signInWithPassword or signUp. An outage or a rate limit (see
// classifyAuthError) is auth_unavailable; any other rejection keeps its auth-js code only if the step expects it.
export function authFailureCode(
  error: { name: string; status?: number; code?: string },
  step: AuthStep,
): AuthErrorCode {
  if (classifyAuthError(error) === "unavailable") {
    return "auth_unavailable";
  }
  const known = STEP_CODES[step].find((code) => code === error.code);
  return known ?? (step === "sign_in" ? "sign_in_failed" : "sign_up_failed");
}

// Message for an `?error=` value; unknown or missing codes show nothing.
export function authErrorMessage(code: string | null): string | null {
  return code !== null && Object.hasOwn(AUTH_ERROR_MESSAGES, code) ? AUTH_ERROR_MESSAGES[code as AuthErrorCode] : null;
}
