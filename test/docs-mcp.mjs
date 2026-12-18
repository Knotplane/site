import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { docsIndex, handleDocsMcp } from "../src/lib/docs-mcp.ts";

const localIndex = new URL("../.cloudflare/output/v1/workers/default/assets/docs-mcp-index.json", import.meta.url);
const endpoint = new URL(process.env.DOCS_MCP_URL ?? "https://knotplane.tah5882.dev/mcp");
const loadDocs = async () => docsIndex.parse(JSON.parse(await readFile(localIndex, "utf8"))).docs;
const transportFetch = process.env.DOCS_MCP_URL ? fetch : (url, init) => handleDocsMcp(new Request(url, init), loadDocs);
const rpc = (method, params, headers = {}) => transportFetch(endpoint, {
  method: "POST",
  headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...headers },
  body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  redirect: "error",
});

test("public docs MCP works with the official Streamable HTTP client", async () => {
  const client = new Client({ name: "knotplane-docs-test", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(endpoint, { fetch: transportFetch });
  try {
    await client.connect(transport);
    assert.equal(client.getServerVersion().name, "knotplane-docs");
    assert.equal(transport.sessionId, undefined);
    const list = await client.listTools();
    assert.deepEqual(list.tools.map((tool) => tool.name).sort(), ["get_doc", "search_docs"]);
    assert.ok(list.tools.every((tool) => tool.annotations?.readOnlyHint === true));
    const search = await client.callTool({ name: "search_docs", arguments: { query: "Docker Desktop", limit: 6 } });
    const result = search.structuredContent.results.find((entry) => entry.id === "start#vm-hosts");
    assert.ok(result, JSON.stringify(search));
    assert.equal(result.url, "https://knotplane.tah5882.dev/docs/start/#vm-hosts");
    const page = await client.callTool({ name: "get_doc", arguments: { id: result.id } });
    assert.match(page.structuredContent.text, /Docker Desktop/);
    assert.equal(page.structuredContent.url, result.url);
    const empty = await client.callTool({ name: "search_docs", arguments: { query: "nonesuchnotfound534p", limit: 1 } });
    assert.deepEqual(empty.structuredContent.results, []);
    const japanese = await client.callTool({ name: "search_docs", arguments: { query: "バックアップ", limit: 3 } });
    assert.equal(japanese.structuredContent.results.length, 3);
    for (const id of ["https://example.com/", "../install.sh", "private"]) {
      const forbidden = await client.callTool({ name: "get_doc", arguments: { id } });
      assert.equal(forbidden.isError, true);
    }
    const oversizedQuery = await client.callTool({ name: "search_docs", arguments: { query: "x".repeat(161) } });
    assert.equal(oversizedQuery.isError, true);
  } finally { await client.close(); }
});

test("origins, methods and invalid protocol inputs fail closed", async () => {
  assert.equal((await transportFetch(endpoint, { redirect: "error" })).status, 405);
  assert.equal((await transportFetch(endpoint, { method: "DELETE", redirect: "error" })).status, 405);
  assert.equal((await rpc("tools/list", {}, { Origin: "https://example.com" })).status, 403);
  assert.equal((await rpc("tools/list", {}, { Origin: "https://knotplane.tah5882.dev" })).status, 200);
  assert.equal((await rpc("tools/list", {}, { "MCP-Protocol-Version": "2000-01-01" })).status, 400);
  assert.equal((await transportFetch(endpoint, { method: "POST", body: "x" })).status, 415);
  const invalid = await transportFetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{" });
  assert.equal(invalid.status, 400);
  const tooLarge = await rpc("tools/call", { name: "get_doc", arguments: { id: "x".repeat(16_385) } });
  assert.equal(tooLarge.status, 413);
});

test("index only includes the six public pages and their generated heading links", async () => {
  const docs = await loadDocs();
  assert.deepEqual(docs.filter((doc) => !doc.id.includes("#")).map((doc) => doc.id).sort(),
    ["connect", "deploy", "developers", "operations", "platform", "start"]);
  for (const { id, url } of docs) {
    const [slug, anchor] = id.split("#");
    assert.equal(url, `https://knotplane.tah5882.dev/docs/${slug}/${anchor ? "#" + anchor : ""}`);
    if (anchor) {
      const html = await readFile(new URL(`docs/${slug}/index.html`, localIndex), "utf8");
      assert.ok(html.includes(`id="${anchor}"`));
    }
  }
  const cfg = JSON.parse(await readFile(new URL("../.cloudflare/output/v1/workers/default/worker.config.json", import.meta.url), "utf8"));
  assert.deepEqual(cfg.env, { ASSETS: { type: "assets" } });
});
