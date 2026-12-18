import { defineConfig } from "cf/config";

export default defineConfig({
  worker: {
    name: "knotplane-site",
    compatibilityDate: "2026-12-17",
    domains: ["knotplane.tah5882.dev"],
    workersDev: false,
    assets: {
      htmlHandling: "force-trailing-slash",
      runWorkerFirst: ["/mcp", "/mcp/"],
    },
  },
});
