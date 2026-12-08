// The Worker version id (Cloudflare version_metadata) on every response. The deploy job polls it to know
// that the version it deployed, or rolled back to, is the one answering before it runs the smoke test.
export const WORKER_VERSION_HEADER = "X-Worker-Version";

export function withVersionHeader(response: Response, versionId: string | undefined): Response {
  if (!versionId) {
    return response;
  }
  try {
    response.headers.set(WORKER_VERSION_HEADER, versionId);
    return response;
  } catch {
    // Immutable headers (Response.redirect, fetch responses): copy the response, which keeps status and body.
    const copy = new Response(response.body, response);
    copy.headers.set(WORKER_VERSION_HEADER, versionId);
    return copy;
  }
}
