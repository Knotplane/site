import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { optimize } = require("svgo");
const cssSelect = require("css-select");
const cssWhat = require("css-what");
const { Document, Element } = require("domhandler");
const packageJson = require("../package.json");
const requireFromSvgo = createRequire(require.resolve("svgo"));
const requireFromSvgoCssSelect = createRequire(requireFromSvgo.resolve("css-select"));

assert.equal(packageJson.overrides["css-what"], "8.1.0", "css-what must use the top-level override");
assert.equal(requireFromSvgo("css-what/package.json").version, "8.1.0", "SVGO resolves the overridden css-what");
assert.equal(requireFromSvgoCssSelect("css-what/package.json").version, "8.1.0", "SVGO's css-select resolves the overridden css-what");

const sample = '<svg xmlns="http://www.w3.org/2000/svg"><style>.glyph > path:not([hidden]) { fill: #0af; }</style><g class="glyph"><path d="M0 0h1v1H0z"/></g></svg>';
const output = optimize(sample).data;

assert.match(output, /class="glyph"/, "SVGO must retain the structural selector target");
assert.match(output, /fill:#0af/, "SVGO must apply the structural selector declaration");
assert.equal(cssWhat.parse(".glyph > path:not([hidden])").length, 1, "css-what parses structural selectors");

const path = new Element("path");
const group = new Element("g", { class: "glyph" }, [path]);
path.parent = group;
const svg = new Element("svg", {}, [group]);
group.parent = svg;
const document = new Document([svg]);
svg.parent = document;
assert.equal(
  cssSelect.selectAll(".glyph > path:not([hidden])", document).length,
  1,
  "css-select resolves structural selectors through css-what",
);

process.stdout.write("Astro build selector dependencies are compatible.\n");
