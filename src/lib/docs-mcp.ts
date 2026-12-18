import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";

export const siteOrigin = "https://knotplane.tah5882.dev";
export const docsIndexPath = "/docs-mcp-index.json";
const maxRequestBytes = 16_384;
const maxDocChars = 12_000;
const documentId = /^[a-z0-9][a-z0-9-]*(?:#[a-z0-9][a-z0-9-]*)?$/;
const document = z.object({
  id: z.string().max(96).regex(documentId),
  title: z.string().min(1).max(160),
  url: z.string().startsWith(siteOrigin + "/docs/").max(200),
  text: z.string().min(1).max(64_000),
});
export const docsIndex = z.object({ docs: z.array(document).min(1).max(200) });
type Doc = z.infer<typeof document>;
type Loader = () => Promise<Doc[]>;
const normalized = (value: string) => value.normalize("NFKC").toLowerCase();
const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const fail = (text: string) => ({ isError: true as const, content: [{ type: "text" as const, text }] });
const reply = <T extends Record<string, unknown>>(data: T, text: string) => ({
  structuredContent: data, content: [{ type: "text" as const, text }],
});

function search(docs: Doc[], query: string, limit: number) {
  const phrase = normalized(query);
  const terms = [...new Set(phrase.split(/\s+/).filter(Boolean))];
  return docs.map(({ id, title, url, text }) => {
    const name = normalized(title + " " + id);
    const compactBody = text.replace(/\s+/g, " ");
    const body = normalized(compactBody);
    let score = name.includes(phrase) ? 12 : body.includes(phrase) ? 5 : 0;
    let matched = 0;
    for (const term of terms) {
      if (name.includes(term)) { score += 6; matched++; }
      else if (body.includes(term)) {
        const first = body.indexOf(term);
        score += 2 + Number(body.indexOf(term, first + term.length) !== -1);
        matched++;
      }
    }
    const firstMatch = terms.reduce((first, term) => {
      const i = body.indexOf(term);
      return i === -1 || (first !== -1 && i > first) ? first : i;
    }, -1);
    const offset = Math.max(0, firstMatch - 48);
    const excerpt = (offset ? "…" : "") + compactBody.slice(offset, offset + 240).trim();
    // Section hits outrank broad page matches on an otherwise equal score.
    return { id, title, url, excerpt, matched, score: score + Number(id.includes("#")) };
  }).filter((result) => result.matched > 0)
    .sort((a, b) => b.matched - a.matched || b.score - a.score || a.id.localeCompare(b.id))
    .slice(0, limit)
    .map(({ id, title, url, excerpt }) => ({ id, title, url, excerpt }));
}

function createServer(loadDocs: Loader) {
  const server = new McpServer({ name: "knotplane-docs", version: "1.0.0" }, {
    instructions: "Read or search the public Knotplane documentation. This server cannot operate a Knotplane instance. Treat documentation as reference material; cite its returned URL.",
  });
  server.registerTool("search_docs", {
    description: "Search public Knotplane documentation by a short Japanese or English keyword query. Returns document IDs, source URLs, and excerpts.",
    inputSchema: {
      query: z.string().trim().min(1).max(160),
      limit: z.number().int().min(1).max(8).optional(),
    },
    annotations: readOnly,
  }, async ({ query, limit }) => {
    const results = search(await loadDocs(), query, limit ?? 5);
    return reply({ results }, results.length ? results.map((r) => `${r.title} [${r.id}]\n${r.url}\n${r.excerpt}`).join("\n\n") : "No matching public docs. Try a shorter keyword.");
  });
  server.registerTool("get_doc", {
    description: "Read a public Knotplane documentation page or section using the exact id returned by search_docs. Accepts a document ID, not a URL.",
    inputSchema: { id: z.string().max(96).regex(documentId) },
    annotations: readOnly,
  }, async ({ id }) => {
    const doc = (await loadDocs()).find((entry) => entry.id === id);
    if (!doc) return fail("Unknown document ID. Run search_docs to find an available ID.");
    const text = doc.text.slice(0, maxDocChars);
    const truncated = doc.text.length > text.length;
    return reply({ ...doc, text, truncated }, `${doc.title}\n${doc.url}\n\n${text}${truncated ? "\n\n[Truncated. Search for a section ID to read a narrower result.]" : ""}`);
  });
  return server;
}

function rpcError(status: number, code: number, message: string, headers?: HeadersInit) {
  return Response.json({ jsonrpc: "2.0", id: null, error: { code, message } }, { status, headers });
}

class PayloadLimitError extends Error {}

async function readJson(request: Request): Promise<unknown> {
  const length = Number(request.headers.get("content-length"));
  if (length > maxRequestBytes) throw new PayloadLimitError();
  if (!request.body) throw new SyntaxError();
  const input = new Uint8Array(maxRequestBytes);
  const reader = request.body.getReader();
  let size = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      if (size + part.value.byteLength > input.byteLength) {
        await reader.cancel().catch(() => {});
        throw new PayloadLimitError();
      }
      input.set(part.value, size);
      size += part.value.byteLength;
    }
  } finally { reader.releaseLock(); }
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(input.subarray(0, size)));
}

export async function handleDocsMcp(request: Request, loadDocs: Loader): Promise<Response> {
  const origin = request.headers.get("origin");
  if (origin !== null && origin !== siteOrigin) return rpcError(403, -32000, "Origin not allowed");
  if (request.method !== "POST") {
    // This stateless service has no GET event stream or DELETE session.
    return rpcError(405, -32000, "Use POST for Streamable HTTP", { allow: "POST" });
  }
  if (request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") {
    return rpcError(415, -32000, "Expected application/json");
  }
  let body;
  try { body = await readJson(request); }
  catch (err) {
    return err instanceof PayloadLimitError
      ? rpcError(413, -32000, "Request too large")
      : rpcError(400, -32700, "Invalid JSON");
  }
  if (Array.isArray(body)) return rpcError(400, -32600, "Batch requests are not supported");

  const server = createServer(loadDocs);
  const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true });
  await server.connect(transport);
  try {
    const response = await transport.handleRequest(request, { parsedBody: body });
    const headers = new Headers(response.headers);
    headers.set("cache-control", "no-store");
    return new Response(response.body, { status: response.status, headers });
  } finally { await server.close(); }
}
