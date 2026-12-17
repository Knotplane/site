import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const sourceDirectory = new URL("../src/documents/", import.meta.url);
const documents = [
  ["guide.mdx", ["install", "quickstart"], ["01", "02"]],
  ["deploy.mdx", ["canvas", "deploy", "revisions"], ["03", "04", "05"]],
  ["connect.mdx", ["github", "environments", "variables", "network", "resources"], ["06", "07", "08", "09", "10"]],
  ["sdk.mdx", ["cli", "bindings", "rpc"], ["11", "12", "13"]],
  ["platform.mdx", ["groups", "data", "runtime", "extensions"], ["14", "15", "16", "17"]],
  ["operations.mdx", ["team", "operations", "recovery", "host"], ["18", "19", "20", "21"]],
];

const expectedIds = documents.flatMap(([, ids]) => ids);
const page = await readFile(fileURLToPath(new URL("../src/pages/docs/index.astro", import.meta.url)), "utf8");
const html = await readFile(fileURLToPath(new URL("../dist/docs/index.html", import.meta.url)), "utf8");

for (const [file, ids, numbers] of documents) {
  const document = await readFile(fileURLToPath(new URL(file, sourceDirectory)), "utf8");

  for (const [id, number] of ids.map((id, index) => [id, numbers[index]])) {
    assert.match(document, new RegExp(`<section className="doc-section" id="${id}">`));
    assert.match(document, new RegExp(`<div className="section-heading"><span>${number}</span><h3>`));
    assert.match(html, new RegExp(`<section class="doc-section" id="${id}">`));
    assert.match(html, new RegExp(`href="#${id}"`));
  }
}

for (const file of documents.slice(1).map(([file]) => file.replace(".mdx", ""))) {
  const component = file[0].toUpperCase() + file.slice(1);
  assert.match(page, new RegExp(`import ${component} from "\\.\\./\\.\\./documents/${file}\\.mdx";`));
  assert.match(page, new RegExp(`<${component} />`));
}

assert.deepEqual(new Set(expectedIds).size, expectedIds.length, "section IDs must be unique");
assert.match(page, /navigationGroups/);
assert.match(page, /docs-nav-scroll/);
assert.match(html, /aria-label="ドキュメント目次"/);
assert.match(html, /KNOTPLANE \/ GUIDE/);

assert.match(html, /id="vm-hosts"/, "the VM installation guide must be visible");
assert.ok(html.includes("https://github.com/Knotplane/installer/tree/main/vm"), "the VM guide must link to the supported provisioning scripts");

const navigation = html.match(/<nav class="docs-nav-scroll">([\s\S]*?)<\/nav>/)?.[1];
assert.ok(navigation, "the built page must contain the grouped navigation");
const navigationIds = [...navigation.matchAll(/href="#([^"]+)"/g)].map(([, id]) => id);
assert.deepEqual(navigationIds, expectedIds, "navigation must follow the document order");

const htmlIds = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map(([, id]) => id));
for (const [, target] of html.matchAll(/href="#([^"]+)"/g)) {
  assert.ok(htmlIds.has(target), `internal link #${target} must point to an element on the page`);
}

const inspectedInstallCommand = `curl --fail --show-error --location --proto '=https' --tlsv1.2 https://knotplane.tah5882.dev/install.sh --output /tmp/knotplane-install.sh
less /tmp/knotplane-install.sh
sudo bash /tmp/knotplane-install.sh`;
const copiedInstallCommand = "curl -fsSL https://knotplane.tah5882.dev/install.sh | sudo bash";
const decodeCodeEntities = (code) => code
  .replaceAll("&#39;", "'")
  .replaceAll("&quot;", "\"")
  .replaceAll("&amp;", "&")
  .replaceAll("&lt;", "<")
  .replaceAll("&gt;", ">");
const renderedCodeElements = [...html.matchAll(/<code(?:\s[^>]*)?>([\s\S]*?)<\/code>/g)].map(([, code]) => code);
const codeElements = renderedCodeElements.map(decodeCodeEntities);
assert.equal(codeElements.find((code) => code.includes("curl --fail")), inspectedInstallCommand, "the inspected installer command must render as a literal usable command");
assert.equal(codeElements.find((code) => code.includes("curl -fsSL")), copiedInstallCommand, "the copied installer command must render as a literal usable command");
assert.match(html, /data-copy-command="curl -fsSL https:\/\/knotplane\.tah5882\.dev\/install\.sh \| sudo bash"/, "the copy button must use the exact rendered command");
for (const [index, code] of codeElements.entries()) {
  assert.doesNotMatch(renderedCodeElements[index], /<a\b/i, "commands must not contain autolink markup");
  assert.doesNotMatch(code, /[“”‘’–—]/, "code examples must not contain smart quotes or smart dashes");
}

process.stdout.write(`usage documentation test passed for ${expectedIds.length} sections\n`);
