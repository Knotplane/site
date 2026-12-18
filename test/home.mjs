import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const html = await readFile(fileURLToPath(new URL("../.cloudflare/output/v1/workers/default/assets/index.html", import.meta.url)), "utf8");
const guide = await readFile(fileURLToPath(new URL("../src/documents/guide.mdx", import.meta.url)), "utf8");

assert.match(html, /href="https:\/\/github\.com\/Knotplane"/, "the built page must link to the official GitHub organization");
assert.match(html, /href="#install"/, "the built page must expose an in-page installation CTA");
assert.match(html, /href="\/docs\/start\/#install"/, "the built page must link to the installation guide");
assert.match(html, /\bid="install"/, "the built page must contain the installation section");

const decodeHtml = (value) => value
  .replaceAll("&amp;", "&")
  .replaceAll("&#39;", "'")
  .replaceAll("&quot;", '"')
  .replaceAll("&lt;", "<")
  .replaceAll("&gt;", ">");
const renderedText = decodeHtml(html);
const publicInstallCommand = "curl -fsSL https://knotplane.tah5882.dev/install.sh | sudo bash";
const localInstallCommand = `${publicInstallCommand} -s -- --local-only`;
assert.ok(guide.includes(publicInstallCommand), "the docs must define the public VPS command");
assert.ok(guide.includes(localInstallCommand), "the docs must define the local-only command");

const codeElements = [...renderedText.matchAll(/<code(?:\s[^>]*)?>([\s\S]*?)<\/code>/g)].map(([, code]) => code);
assert.ok(codeElements.includes(publicInstallCommand), "the LP must use the documented public VPS command");
assert.ok(codeElements.includes(localInstallCommand), "the LP must use the documented local-only command");

assert.match(html, /href="\/docs\/start\/#vm-hosts">macOS・Windows/, "the landing page must offer the VM hosting guide");
const docsLinks = [...html.matchAll(/href="(\/docs\/[a-z]+\/)#([^"#]+)"/g)];
assert.ok(docsLinks.length > 0, "the LP must link to at least one documented section");
for (const [, path, id] of docsLinks) {
  const docsHtml = await readFile(new URL(`../.cloudflare/output/v1/workers/default/assets${path}index.html`, import.meta.url), "utf8");
  assert.ok(docsHtml.includes(`id="${id}"`), `LP documentation link ${path}#${id} must point to an existing docs section`);
}


process.stdout.write(`home landing page test passed for ${new Set(docsLinks).size} docs links\n`);
