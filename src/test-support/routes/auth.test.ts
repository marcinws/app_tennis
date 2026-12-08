import type { APIContext } from "astro";
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from "vitest";

// A minimal auth-js double: each test sets what the next call returns. The real module imports
// astro:env/server, which Vitest cannot resolve.
const authResult = vi.hoisted(() => {
  const state: { value: { error: unknown } } = { value: { error: null } };
  return state;
});
vi.mock("@/lib/supabase", () => {
  const respond = () => Promise.resolve({ data: { user: null, session: null }, ...authResult.value });
  return {
    createClient: () => ({ auth: { signInWithPassword: respond, signUp: respond, signOut: respond } }),
  };
});

import { POST as signIn } from "@/pages/api/auth/signin";
import { POST as signOut } from "@/pages/api/auth/signout";
import { POST as signUp } from "@/pages/api/auth/signup";

const NETWORK_FAILURE = { name: "AuthRetryableFetchError", status: 0, message: "fetch failed" };
const WRONG_PASSWORD = {
  name: "AuthApiError",
  status: 400,
  code: "invalid_credentials",
  message: "Invalid login credentials",
};

function call(route: typeof signIn, path: string) {
  const form = new FormData();
  form.set("email", "parent@example.com");
  form.set("password", "secret-password");
  const request = new Request(`http://localhost${path}`, { method: "POST", body: form });
  const redirect = (location: string) => new Response(null, { status: 302, headers: { Location: location } });
  return route({ request, cookies: {}, redirect, locals: { user: null } } as unknown as APIContext);
}

let error: MockInstance<typeof console.error>;
let warn: MockInstance<typeof console.warn>;

beforeEach(() => {
  authResult.value = { error: null };
  error = vi.spyOn(console, "error").mockImplementation(() => undefined);
  warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe.each([
  ["sign-in", signIn, "/api/auth/signin", "/auth/signin", "sign_in"],
  ["sign-up", signUp, "/api/auth/signup", "/auth/signup", "sign_up"],
] as const)("%s route", (_, route, path, page, step) => {
  // Regression (observability audit 2026-12-07, AU1/AU2): an Auth outage was a redirect with
  // "fetch failed" on the form and no log line, the same as a wrong password.
  it("logs an Auth outage and redirects with auth_unavailable", async () => {
    authResult.value = { error: NETWORK_FAILURE };

    const response = await call(route, path);

    expect(response.headers.get("Location")).toBe(`${page}?error=auth_unavailable`);
    expect(error).toHaveBeenCalledWith(
      "Supabase Auth unavailable",
      expect.objectContaining({ step, name: "AuthRetryableFetchError", status: 0, message: "fetch failed" }),
    );
  });
});

describe("sign-in route", () => {
  it("redirects a wrong password with a fixed code and no error log", async () => {
    authResult.value = { error: WRONG_PASSWORD };

    const response = await call(signIn, "/api/auth/signin");

    expect(response.headers.get("Location")).toBe("/auth/signin?error=invalid_credentials");
    expect(error).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
  });

  // Confirmation emails that never arrive show up only here (audit 2026-12-07, AU5).
  it("warns when the email is not confirmed", async () => {
    authResult.value = {
      error: { name: "AuthApiError", status: 400, code: "email_not_confirmed", message: "Email not confirmed" },
    };

    const response = await call(signIn, "/api/auth/signin");

    expect(response.headers.get("Location")).toBe("/auth/signin?error=email_not_confirmed");
    expect(warn).toHaveBeenCalledWith(
      "Supabase Auth rejected the request",
      expect.objectContaining({ step: "sign_in", code: "email_not_confirmed" }),
    );
  });

  it("redirects home after a successful sign-in", async () => {
    const response = await call(signIn, "/api/auth/signin");

    expect(response.headers.get("Location")).toBe("/");
    expect(error).not.toHaveBeenCalled();
  });
});

describe("sign-out route", () => {
  // Regression (observability audit 2026-12-07, AU4/P7): the signOut result was discarded.
  it("logs a failed sign-out", async () => {
    authResult.value = { error: NETWORK_FAILURE };

    await call(signOut, "/api/auth/signout");

    expect(error).toHaveBeenCalledWith(
      "Supabase sign-out failed",
      expect.objectContaining({ name: "AuthRetryableFetchError", status: 0, message: "fetch failed" }),
    );
  });

  it("does not log a successful sign-out", async () => {
    const response = await call(signOut, "/api/auth/signout");

    expect(response.headers.get("Location")).toBe("/");
    expect(error).not.toHaveBeenCalled();
  });
});
