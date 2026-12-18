import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { docsIndex, docsIndexPath, handleDocsMcp } from "../lib/docs-mcp.ts";

export const prerender = false;
let cached: ReturnType<typeof docsIndex.parse>["docs"] | undefined;

export const ALL: APIRoute = ({ request }) => handleDocsMcp(request, async () => {
  if (cached) return cached;
  const { ASSETS } = env;
  if (!ASSETS) throw new Error("Public documentation index is unavailable.");
  // Only this fixed first-party build artifact is reachable; arguments never become paths.
  const response = await ASSETS.fetch(new Request(new URL(docsIndexPath, request.url)));
  if (!response.ok) throw new Error("Public documentation index is unavailable.");
  cached = docsIndex.parse(await response.json()).docs;
  return cached;
});
