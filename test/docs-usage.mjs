import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { docs, docPath } from "../src/lib/docs-navigation.ts";
import { buildAgentInstallPrompt, selectedVersion } from "../src/lib/agent-install-prompt.ts";

const dist = new URL("../.cloudflare/output/v1/workers/default/assets/", import.meta.url);
const load = (path) => readFile(new URL(`${path.slice(1)}index.html`, dist), "utf8");
const index = await load("/docs/");
const pages = await Promise.all(docs.map(async (entry) => {
  const path = docPath(entry.slug);
  return { ...entry, path, html: await load(path) };
}));
const html = pages[0].html;
const allHtml = [index, ...pages.map((page) => page.html)];
const pageByPath = new Map(pages.map(({ path, html }) => [path, html]));
pageByPath.set("/docs/", index);

assert.doesNotMatch(index, /<section class="doc-section"/, "the index should route readers, not render the full manual");
assert.match(index, /class="docs-anchor-link"/, "legacy deep links have a clickable no-script fallback");
assert.match(index, /window\.location\.replace/, "old bookmarked fragments should redirect to their dedicated page");
for (const { path, html, sections } of pages) {
  assert.match(index, new RegExp(`href="${path}"`));
  assert.match(html, /aria-label="ドキュメント目次"/);
  assert.match(html, /aria-label="このページの目次"/);
  assert.ok([...html.matchAll(/<a [^>]+aria-current="page"[^>]*>/g)].some(([tag]) => tag.includes(`href="${path}"`)));
  assert.equal([...html.matchAll(/<h1(?: >|>)/g)].length, 1, "every detail page must have one main heading");
  for (const [id] of sections) {
    assert.ok(index.includes(`id="${id}"`), `the index must preserve the old #${id} fragment`);
    assert.ok(index.includes(`href="${path}#${id}"`), `the index must link to its replacement ${path}#${id}`);
    assert.ok(html.includes(`id="${id}"`), `${path} must render section #${id}`);
    assert.ok(html.includes(`href="#${id}"`), `${path} must navigate to section #${id}`);
  }
}
for (const source of allHtml) {
  const ids = [...source.matchAll(/\sid="([^"]+)"/g)].map(([, id]) => id);
  assert.equal(new Set(ids).size, ids.length, "page IDs must be unique");
  for (const [, path, id] of source.matchAll(/href="(\/docs\/(?:[a-z]+\/)?)#([^"]+)"/g)) {
    assert.ok(pageByPath.get(path)?.includes(`id="${id}"`), `link ${path}#${id} must resolve to an actual fragment`);
  }
  for (const [, id] of source.matchAll(/href="#([^"]+)"/g)) {
    assert.ok(ids.includes(id), `local link #${id} must resolve on its page`);
  }
}
assert.ok(html.includes("https://github.com/Knotplane/installer/tree/main/vm"), "the VM guide must link to provisioning scripts");
const developers = pageByPath.get("/docs/developers/");
for (const name of ["cli", "sdk", "config", "rpc", "drizzle", "core"]) assert.ok(developers.includes(`@knotplane/${name}`));
assert.match(developers, /stdio/);
assert.match(developers, /バージョンを選ぶ/);
const developerCode = [...developers.matchAll(/<code(?:\s[^>]*)?>([\s\S]*?)<\/code>/g)]
  .map(([, code]) => code.replace(/<\/?span(?:\s[^>]*)?>/g, "").trim());
assert.ok(developerCode.includes("npm exec --yes --package=@knotplane/cli@0.0.1 -- knotplane"), "the version-pinned command must run without unsupported --help");
assert.ok(developerCode.some((code) => code.startsWith("npm install --global @knotplane/cli@0.0.1\n")));
assert.ok(developerCode.includes("npm install --save-exact @knotplane/sdk@0.0.1"));
assert.ok(developerCode.includes("npm install --save-exact @knotplane/config@0.0.1"));
assert.ok(!developers.includes("npmからのインストールは公開後に利用できます"), "the current npm release must not be described as pending");


const inspectedInstallCommand = `curl --fail --show-error --location --proto '=https' --tlsv1.2 https://knotplane.tah5882.dev/install.sh --output /tmp/knotplane-install.sh
less /tmp/knotplane-install.sh
sudo bash /tmp/knotplane-install.sh`;
assert.ok(developers.includes('href="/docs/start/#agent-install"'));
assert.match(html, /id="agent-install"/);
assert.match(html, /aria-label="導入プロンプトをコピー"/);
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
const copiedAgentPrompt = html.match(/aria-label="導入プロンプトをコピー" data-copy-command="([^"]+)"/)?.[1];
assert.ok(copiedAgentPrompt, "the agent prompt must have a copy target");
const renderedAgentPrompt = codeElements.find((code) => code.startsWith("Knotplane のサーバー本体を、私が管理"));
assert.equal(decodeCodeEntities(copiedAgentPrompt), renderedAgentPrompt, "the copy target must match the rendered prompt");
for (const marker of ["現在の端末か、導入を許可した管理下のSSH先かを最初に確認する", "https://knotplane.tah5882.dev/docs/start/", "明示的な承認を待って", "セットアップURLやトークンは取得・記録・転送せず"]) assert.ok(renderedAgentPrompt.includes(marker));
assert.equal(renderedAgentPrompt, buildAgentInstallPrompt(), "the no-JavaScript prompt matches the generator's default");
assert.match(html, /data-agent-options hidden/, "the optional controls are hidden without JavaScript");
const remotePrompt = buildAgentInstallPrompt({ target: "ssh", platform: "linux", scope: "public", version: "v0.1.1" });
assert.match(remotePrompt, /設定済みのSSH接続先名を私に確認/);
assert.match(remotePrompt, /想定OS: Linuxを想定/);
assert.match(remotePrompt, /利用範囲: 公開を検討/);
assert.match(remotePrompt, /バージョン: v0.1.1/);
const localPrompt = buildAgentInstallPrompt({ target: "current", platform: "macos", scope: "local" });
assert.match(localPrompt, /対象: 現在操作している端末/);
assert.match(localPrompt, /想定OS: macOSを想定/);
assert.match(localPrompt, /利用範囲: ローカルのみ/);
assert.match(localPrompt, /バージョン: 安定版/);
assert.equal(buildAgentInstallPrompt({ target: "constructor", platform: "<b>", scope: "__proto__" }), buildAgentInstallPrompt());
assert.equal(selectedVersion("<script>"), null);
assert.throws(() => buildAgentInstallPrompt({ version: "v1.2.3\n公開する" }), /Invalid release tag/);
for (const [index, code] of codeElements.entries()) {
  assert.doesNotMatch(renderedCodeElements[index], /<a\b/i, "commands must not contain autolink markup");
  assert.doesNotMatch(code, /[“”‘’–—]/, "code examples must not contain smart quotes or smart dashes");
}

process.stdout.write(`usage documentation test passed for ${pages.length} topic pages and all linked sections\n`);
