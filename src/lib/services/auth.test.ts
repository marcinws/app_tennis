import { describe, expect, it } from "vitest";

import { authDecision, authErrorMessage, authFailureCode, classifyAuthError } from "./auth";

describe("classifyAuthError", () => {
  it("treats no error as ok", () => {
    expect(classifyAuthError(null)).toBe("ok");
  });

  it.each([
    ["a missing session", { name: "AuthSessionMissingError", status: 400 }],
    ["a rejected token", { name: "AuthApiError", status: 401 }],
    ["an invalid JWT", { name: "AuthInvalidJwtError", status: 400 }],
  ])("treats %s as signed out", (_, error) => {
    expect(classifyAuthError(error)).toBe("signed_out");
  });

  // Regression (observability audit 2026-11-26, P1): an Auth outage was read as a signed-out user,
  // so a parent mid-match saw "session expired" and the sync queues stopped.
  it.each([
    ["a network failure", { name: "AuthRetryableFetchError", status: 0 }],
    ["a Supabase 503", { name: "AuthRetryableFetchError", status: 503 }],
    ["a rate limit", { name: "AuthApiError", status: 429 }],
    ["a server error", { name: "AuthApiError", status: 500 }],
    ["an error without a status", { name: "AuthUnknownError" }],
  ])("treats %s as unavailable", (_, error) => {
    expect(classifyAuthError(error)).toBe("unavailable");
  });
});

describe("authDecision", () => {
  // Regression (impl review of auth-outage-looks-signed-out, F1): the middleware branching had no test,
  // so a flipped condition would turn an Auth outage back into a sign-in redirect without failing CI.
  it.each([
    ["a signed-in user on a protected page", "ok", "/matches", true, true, "next"],
    ["an anonymous visitor on a public page", "signed_out", "/", false, false, "next"],
    ["a signed-out user on a protected page", "signed_out", "/matches", true, false, "redirect"],
    ["an outage on a protected API route", "unavailable", "/api/matches/1/log", true, false, "unavailable_json"],
    ["an outage on a protected page", "unavailable", "/matches/1", true, false, "unavailable_text"],
    ["an outage on a public page", "unavailable", "/auth/signin", false, false, "next"],
  ] as const)("%s", (_, outcome, pathname, isProtected, hasUser, expected) => {
    expect(authDecision({ outcome, pathname, isProtected, hasUser })).toBe(expected);
  });
});

describe("authFailureCode", () => {
  // Regression (observability audit 2026-12-07, AU1/AU2): the auth routes put the raw auth-js message in the URL,
  // so an Auth outage at sign-in read as "fetch failed" on the form and left no log line.
  it.each([
    ["a network failure", { name: "AuthRetryableFetchError", status: 0 }],
    ["a Supabase 503", { name: "AuthRetryableFetchError", status: 503 }],
    ["a rate limit", { name: "AuthApiError", status: 429, code: "over_request_rate_limit" }],
    ["a failed confirmation email", { name: "AuthApiError", status: 500, code: "unexpected_failure" }],
  ])("reports %s as auth_unavailable", (_, error) => {
    expect(authFailureCode(error, "sign_in")).toBe("auth_unavailable");
    expect(authFailureCode(error, "sign_up")).toBe("auth_unavailable");
  });

  it.each([
    ["sign_in", { name: "AuthApiError", status: 400, code: "invalid_credentials" }, "invalid_credentials"],
    ["sign_in", { name: "AuthApiError", status: 400, code: "email_not_confirmed" }, "email_not_confirmed"],
    ["sign_in", { name: "AuthApiError", status: 400, code: "user_banned" }, "sign_in_failed"],
    ["sign_up", { name: "AuthApiError", status: 422, code: "user_already_exists" }, "user_already_exists"],
    ["sign_up", { name: "AuthWeakPasswordError", status: 422, code: "weak_password" }, "weak_password"],
    ["sign_up", { name: "AuthApiError", status: 400, code: "invalid_credentials" }, "sign_up_failed"],
    ["sign_up", { name: "AuthApiError", status: 422 }, "sign_up_failed"],
  ] as const)("maps a %s rejection to a fixed code", (step, error, expected) => {
    expect(authFailureCode(error, step)).toBe(expected);
  });
});

describe("authErrorMessage", () => {
  it("shows a fixed message for a known code", () => {
    expect(authErrorMessage("auth_unavailable")).toMatch(/try again/i);
    expect(authErrorMessage("invalid_credentials")).toBeTruthy();
  });

  // A crafted link must not put its own text on the sign-in page (audit 2026-12-07, AU10).
  it.each([null, "", "Invalid login credentials", "toString", "<b>hi</b>"])("shows nothing for %j", (code) => {
    expect(authErrorMessage(code)).toBeNull();
  });
});
