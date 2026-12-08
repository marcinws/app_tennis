import { describe, expect, it } from "vitest";

import { WORKER_VERSION_HEADER, withVersionHeader } from "./worker-version";

describe("withVersionHeader", () => {
  // Regression (deploy of PR #24, run 48024313359): the deploy job could not tell which Worker version
  // answered, so the post-deploy smoke ran against the old version and rolled back a good deploy.
  it("adds the version to a page response", async () => {
    const response = withVersionHeader(new Response("ok", { status: 200 }), "9dbc8257");

    expect(response.headers.get(WORKER_VERSION_HEADER)).toBe("9dbc8257");
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("ok");
  });

  // Response.redirect() has immutable headers; setting one on it throws.
  it("adds the version to a redirect with immutable headers", () => {
    const response = withVersionHeader(Response.redirect("http://localhost/auth/signin", 302), "9dbc8257");

    expect(response.headers.get(WORKER_VERSION_HEADER)).toBe("9dbc8257");
    expect(response.status).toBe(302);
    expect(response.headers.get("Location")).toBe("http://localhost/auth/signin");
  });

  it("leaves the response alone without a version", () => {
    const original = new Response("ok");

    expect(withVersionHeader(original, undefined)).toBe(original);
    expect(original.headers.has(WORKER_VERSION_HEADER)).toBe(false);
  });
});
