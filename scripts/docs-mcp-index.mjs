import { readFile, writeFile } from "node:fs/promises";
import { parse } from "parse5";

// Fixed allowlist: only rendered public documentation; never index other assets.
const slugs = ["start", "deploy", "connect", "developers", "platform", "operations"];
const origin = "https://knotplane.tah5882.dev";
const ignored = new Set(["script", "style", "nav", "svg", "button", "footer"]);
const block = new Set(["div", "section", "p", "ol", "ul", "details", "summary", "table", "tr", "blockquote"]);
const children = (node) => node.childNodes ?? [];
const attr = (node, name) => node.attrs?.find((a) => a.name === name)?.value;
const hasClass = (node, name) => attr(node, "class")?.split(/\s+/).includes(name);
const find = (node, predicate) => predicate(node) ? node : children(node).map((c) => find(c, predicate)).find(Boolean);
const plain = (node) => node.nodeName === "#text" ? node.value :
  ignored.has(node.tagName) || node.nodeName === "#comment" ? "" : children(node).map(plain).join("");
const compact = (text) => text.split(/(\`{3,}\n[\s\S]*?\n\`{3,})/).map((part, i) => i % 2
  ? part
  : part.replace(/[ \t]+/g, " ").replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\n\n")).join("").trim();

export function indexPage(slug, html) {
  const main = find(parse(html), (n) => n.tagName === "main" && hasClass(n, "docs-main"));
  if (!main) throw new Error("Docs MCP cannot find the public article: " + slug);
  const title = plain(find(main, (n) => n.tagName === "h1")).trim();
  const pageUrl = origin + "/docs/" + slug + "/";
  const sections = [];
  const parts = [];
  const heading = (anchor, headingTitle) => {
    if (!/^[a-z0-9][a-z0-9-]*$/.test(anchor) || !headingTitle || sections.some((s) => s.anchor === anchor)) {
      throw new Error("Unexpected public documentation anchor: " + slug + "#" + anchor);
    }
    sections.push({ anchor, title: headingTitle, start: parts.length });
  };

  function visit(node) {
    const tag = node.tagName;
    if (node.nodeName === "#text") {
      parts.push(node.value.replace(/\s+/g, " "));
      return;
    }
    if (ignored.has(tag) || hasClass(node, "docs-hero") || node.nodeName === "#comment") return;
    if (tag === "pre") {
      const value = plain(node).trim();
      const fence = "`".repeat(Math.max(3, ...(value.match(/`+/g) ?? []).map((x) => x.length + 1)));
      parts.push("\n\n" + fence + "\n" + value + "\n" + fence + "\n\n");
      return;
    }
    const anchor = attr(node, "id");
    if (tag === "section" && anchor) {
      const name = find(node, (c) => c.tagName === "h2");
      heading(anchor, name ? plain(name).trim() : "");
    }
    if (/^h[2-6]$/.test(tag ?? "")) {
      const name = plain(node).trim();
      if (anchor) heading(anchor, name);
      if (name) parts.push("\n\n" + "#".repeat(Number(tag[1])) + " " + name + "\n\n");
      return;
    }
    if (tag === "code") { parts.push("`" + plain(node) + "`"); return; }
    if (tag === "br") { parts.push("\n"); return; }
    if (tag === "li") parts.push("\n- ");
    if (tag === "a") {
      const label = compact(plain(node));
      try {
        const url = new URL(attr(node, "href") ?? "", pageUrl);
        parts.push(label && url.protocol === "https:" ? "[" + label + "](" + url.href + ")" : label);
      } catch { parts.push(label); }
      return;
    }
    if (block.has(tag)) parts.push("\n\n");
    children(node).forEach(visit);
    if (tag === "td" || tag === "th") parts.push(" | ");
    if (block.has(tag)) parts.push("\n\n");
  }

  children(main).forEach(visit);
  if (!sections.length) throw new Error("Docs MCP index is empty: " + slug);
  return [
    { id: slug, title, url: pageUrl, text: compact(parts.join("")) },
    ...sections.map(({ anchor, title: sectionTitle, start }, i) => ({
      id: slug + "#" + anchor, title: sectionTitle, url: pageUrl + "#" + anchor,
      text: compact(parts.slice(start, sections[i + 1]?.start).join("")),
    })),
  ];
}

export default function docsMcpIndex() {
  return {
    name: "knotplane-docs-mcp-index",
    hooks: {
      "astro:build:done": async ({ dir, logger }) => {
        const docs = (await Promise.all(slugs.map(async (slug) =>
          indexPage(slug, await readFile(new URL("docs/" + slug + "/index.html", dir), "utf8")),
        ))).flat();
        if (docs.some((doc) => !doc.text)) throw new Error("Docs MCP index contains an empty record");
        await writeFile(new URL("docs-mcp-index.json", dir), JSON.stringify({ docs }));
        logger.info("Indexed " + docs.length + " public documents and sections for MCP.");
      },
    },
  };
}
