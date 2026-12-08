// The fields auth-js puts on every AuthError; a structural type keeps this free of the SDK internals.
interface AuthError {
  name: string;
  status?: number;
  code?: string;
  message: string;
}
import { EXPECTED_AUTH_REJECTIONS, type AuthErrorCode, type AuthStep } from "@/lib/services/auth";

// auth-js messages can carry a long network cause; the log keeps the start, which names it.
const MESSAGE_MAX_LENGTH = 200;

function details(error: AuthError) {
  return {
    name: error.name,
    status: error.status ?? null,
    code: error.code ?? null,
    message: error.message.slice(0, MESSAGE_MAX_LENGTH),
  };
}

// Writes the Workers Logs line for a failed sign-in or sign-up. An outage is an error (the same text the
// middleware uses, so one query finds both); a rejection the user did not cause is a warning.
export function logAuthFailure(step: AuthStep, code: AuthErrorCode, error: AuthError) {
  if (code === "auth_unavailable") {
    // eslint-disable-next-line no-console -- no error tracker yet; the server log is the only place an Auth outage is visible
    console.error("Supabase Auth unavailable", { step, ...details(error) });
  } else if (!EXPECTED_AUTH_REJECTIONS.includes(code)) {
    // eslint-disable-next-line no-console -- no error tracker yet; the server log is the only place this is visible
    console.warn("Supabase Auth rejected the request", { step, ...details(error) });
  }
}

export function logSignOutFailure(error: AuthError) {
  // eslint-disable-next-line no-console -- no error tracker yet; a failed sign-out may leave the session valid
  console.error("Supabase sign-out failed", details(error));
}
