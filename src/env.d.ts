declare namespace App {
  interface Locals {
    user: import("@supabase/supabase-js").User | null;
  }
}

// Provided by workerd at runtime (the @astrojs/cloudflare adapter imports it too); the project has no
// workers-types package, so only what the code reads is declared.
declare module "cloudflare:workers" {
  export const env: Record<string, unknown>;
}
