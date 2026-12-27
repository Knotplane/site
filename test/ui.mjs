#!/usr/bin/env node
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, extname, isAbsolute, relative, resolve, sep } from "node:path";
import net from "node:net";
import { fileURLToPath } from "node:url";

if (process.env.KNOTPLANE_SITE_E2E !== "1") {
  throw new Error("Refusing to run. Set KNOTPLANE_SITE_E2E=1.");
}

const siteDirectory = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const outputDirectory = resolve(siteDirectory, ".cloudflare/output/v1/workers/default/assets");
const helperDirectory = process.env.KNOTPLANE_E2E_HELPER_DIR;
if (!helperDirectory || !isAbsolute(helperDirectory) || !relative(siteDirectory, helperDirectory).startsWith("..")) {
  throw new Error("Set KNOTPLANE_E2E_HELPER_DIR to an absolute Playwright helper directory outside this repository.");
}
let chromium;
try {
  ({ chromium } = createRequire(resolve(helperDirectory, "package.json"))("playwright"));
} catch {
  throw new Error("playwright must be installed in KNOTPLANE_E2E_HELPER_DIR.");
}

const contentType = (path) => ({
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
})[extname(path)] || "application/octet-stream";

const freePort = () => new Promise((done, reject) => {
  const server = net.createServer();
  server.once("error", reject);
  server.listen(0, "127.0.0.1", () => {
    const address = server.address();
    server.close((error) => error ? reject(error) : done(address.port));
  });
});

const server = createServer(async (request, response) => {
  const url = new URL(request.url || "/", "http://127.0.0.1");
  const requestedPath = url.pathname === "/" ? "index.html" : url.pathname.replace(/^\//, "");
  const target = resolve(outputDirectory, requestedPath.endsWith("/") ? `${requestedPath}index.html` : requestedPath);
  if (relative(outputDirectory, target).startsWith("..") || (!target.startsWith(`${outputDirectory}${sep}`) && target !== outputDirectory)) {
    response.writeHead(404); response.end(); return;
  }
  try {
    const body = await readFile(target);
    response.writeHead(200, { "content-type": contentType(target), "cache-control": "no-store" });
    response.end(body);
  } catch {
    response.writeHead(404); response.end();
  }
});

const rgb = (value) => {
  const values = value.match(/\d+(?:\.\d+)?/g)?.map(Number);
  assert.equal(values?.length, 3, `expected opaque RGB colour, got ${value}`);
  return values;
};
const channel = (value) => {
  const normalized = value / 255;
  return normalized <= 0.04045 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
};
const contrast = (foreground, background) => {
  const luminance = (value) => 0.2126 * channel(value[0]) + 0.7152 * channel(value[1]) + 0.0722 * channel(value[2]);
  const [lighter, darker] = [luminance(foreground), luminance(background)].sort((left, right) => right - left);
  return (lighter + 0.05) / (darker + 0.05);
};
const viewportOverflow = (page) => page.evaluate(() => ({
  document: document.documentElement.scrollWidth,
  viewport: window.innerWidth,
}));
const focusWithKeyboard = async (page, selector) => {
  for (let index = 0; index < 24; index += 1) {
    await page.keyboard.press("Tab");
    if (await page.locator(selector).evaluate((element) => document.activeElement === element)) return;
  }
  throw new Error(`Keyboard focus did not reach ${selector}`);
};

const port = await freePort();
await new Promise((done, reject) => server.listen(port, "127.0.0.1", (error) => error ? reject(error) : done()));
const origin = `http://127.0.0.1:${port}`;
let browser;
try {
  browser = await chromium.launch({ headless: true });
  for (const viewport of [{ width: 320, height: 844 }, { width: 1440, height: 1000 }]) {
    const page = await browser.newPage({ viewport });
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async () => {} } });
    });
    await page.goto(`${origin}/`, { waitUntil: "networkidle" });
    await page.getByRole("link", { name: /サーバーに導入する/ }).click();
    await page.locator("label[for=install-local]").click();
    assert.equal(await page.getByRole("radio", { name: "ローカル専用" }).isChecked(), true);
    await page.locator(".install-local .copy-command").click();
    await page.locator(".install-local .copy-status", { hasText: "コピーしました" }).waitFor();
    assert.match(await page.locator(".install-local code").first().textContent() || "", /--local-only/);
    assert.deepEqual(await viewportOverflow(page), { document: viewport.width, viewport: viewport.width }, `home must not overflow at ${viewport.width}px`);
    const homeContrast = await page.locator(".lead").evaluate((element) => ({
      background: getComputedStyle(document.body).backgroundColor,
      color: getComputedStyle(element).color,
    }));
    assert.ok(contrast(rgb(homeContrast.color), rgb(homeContrast.background)) >= 4.5, "home explanatory text must meet 4.5:1 contrast");
    await page.locator("body").click({ position: { x: 1, y: 1 } });
    await focusWithKeyboard(page, ".install-local .copy-command");
    const focus = await page.locator(".install-local .copy-command").evaluate((element) => {
      const style = getComputedStyle(element);
      return { offset: style.outlineOffset, outline: style.outline };
    });
    assert.match(focus.outline, /2px/, "copy control must retain the shared visible focus outline");
    assert.equal(focus.offset, "3px");

    await page.goto(`${origin}/docs/start/`, { waitUntil: "networkidle" });
    const navigation = page.locator(".docs-nav-scroll");
    if (viewport.width > 800) {
      await page.setViewportSize({ width: viewport.width, height: 320 });
    }
    const navigationLayout = await navigation.evaluate((element) => {
      const parent = element.parentElement;
      const style = getComputedStyle(element);
      const parentStyle = parent ? getComputedStyle(parent) : null;
      const initialScrollTop = element.scrollTop;
      element.scrollTop = element.scrollHeight;
      const scrolled = element.scrollTop;
      element.scrollTop = initialScrollTop;
      return {
        clientHeight: element.clientHeight,
        maxHeight: style.maxHeight,
        overflowY: style.overflowY,
        parentPosition: parentStyle?.position,
        scrollHeight: element.scrollHeight,
        scrolled,
      };
    });
    if (viewport.width > 800) {
      assert.equal(navigationLayout.overflowY, "auto", "desktop documentation navigation must remain independently scrollable");
      assert.ok(navigationLayout.scrollHeight > navigationLayout.clientHeight, "desktop documentation navigation must constrain its own scroll area");
      assert.ok(navigationLayout.scrolled > 0, "desktop documentation navigation must accept independent scrolling");
      await page.setViewportSize(viewport);
    } else {
      assert.equal(navigationLayout.overflowY, "auto", "mobile documentation navigation must retain its managed overflow behavior");
      assert.equal(navigationLayout.maxHeight, "none", "mobile documentation navigation must not retain the desktop height limit");
      assert.equal(navigationLayout.parentPosition, "static", "mobile documentation navigation must leave its sticky desktop position");
      assert.ok(navigationLayout.scrollHeight <= navigationLayout.clientHeight, "mobile documentation navigation must not require its own vertical scroll");
    }
    await page.getByRole("button", { name: "導入プロンプトをコピー" }).click();
    await page.getByText("コピーしました").waitFor();
    assert.deepEqual(await viewportOverflow(page), { document: viewport.width, viewport: viewport.width }, `docs must not overflow at ${viewport.width}px`);
    const docsContrast = await page.locator(".docs-hero p:last-child").evaluate((element) => ({
      background: getComputedStyle(document.body).backgroundColor,
      color: getComputedStyle(element).color,
    }));
    assert.ok(contrast(rgb(docsContrast.color), rgb(docsContrast.background)) >= 4.5, "docs explanatory text must meet 4.5:1 contrast");
    await page.close();
  }

  const failure = await browser.newPage({ viewport: { width: 320, height: 844 } });
  await failure.addInitScript(() => Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined }));
  await failure.goto(`${origin}/docs/start/`, { waitUntil: "networkidle" });
  await failure.getByRole("button", { name: "導入プロンプトをコピー" }).click();
  await failure.getByText("コピーできません。プロンプトを選択してコピーしてください。").waitFor();
  await failure.close();
  process.stdout.write("site UI regression test passed for home and docs at 320px and 1440px\n");
} finally {
  await browser?.close();
  server.closeAllConnections();
  await new Promise((done) => server.close(done));
}
