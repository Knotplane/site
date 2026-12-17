import { defineConfig } from "cf/config";

/**
 * Production hosting configuration for Cloudflare CLI (`cf`).
 *
 * `cf build` turns Astro's static output into Build Output, then
 * `cf deploy --prebuilt` publishes it as an assets-only Worker. Do not add an
 * entrypoint here: this site intentionally has no server-side Worker code.
 */
export default defineConfig({
  worker: {
    name: "knotplane-site",
    compatibilityDate: "2026-12-17",
    domains: ["knotplane.tah5882.dev"],
    workersDev: false,
    assets: {
      htmlHandling: "force-trailing-slash",
    },
  },
});
