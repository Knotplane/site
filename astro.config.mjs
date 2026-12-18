import { defineConfig } from "astro/config";
import mdx from "@astrojs/mdx";
import cloudflare from "@astrojs/cloudflare";
import docsMcpIndex from "./scripts/docs-mcp-index.mjs";


export default defineConfig({
  integrations: [mdx(), docsMcpIndex()],
  adapter: cloudflare({ imageService: "passthrough", prerenderEnvironment: "node" }),
  output: "static",
  session: false,
  trailingSlash: "ignore",
});
