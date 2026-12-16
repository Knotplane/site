import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { optimize } = require("svgo");
const cssSelect = require("css-select");
const cssWhat = require("css-what");
const { Document, Element } = require("domhandler");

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
