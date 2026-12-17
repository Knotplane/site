import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, renameSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";

const [installerDir, revision] = process.argv.slice(2);
if (!installerDir || !/^[a-f0-9]{40}$/.test(revision ?? "")) {
  console.error("Usage: node scripts/promote-installer.mjs <installer-checkout> <full-reviewed-commit-sha>");
  process.exit(1);
}
const git = (...args) => execFileSync("git", ["-C", installerDir, ...args]);
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const manifest = readFileSync(new URL("../public/releases/images.env", import.meta.url), "utf8");
const expected = [...manifest.matchAll(/^KNOTPLANE_HOST_COMMAND_SHA256=([a-f0-9]{64})$/gm)];
if (expected.length !== 1) throw new Error("Published host digest missing or ambiguous");
if (hash(git("show", revision + ":knotplane-host")) !== expected[0][1]) {
  throw new Error("Host command differs from the published manifest. Use publish-image-release.mjs for a bundled release.");
}
const installer = git("show", revision + ":install.sh");
if (!installer.length) throw new Error("Installer script is empty");
execFileSync("bash", ["-n"], { input: installer });
const out = new URL("../public/", import.meta.url);
const dir = mkdtempSync(new URL(".installer-promotion-", out));
try {
  writeFileSync(join(dir, "install.sh"), installer, { mode: 0o755 });
  renameSync(join(dir, "install.sh"), new URL("install.sh", out));
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log("Promoted installer " + revision + " (sha256 " + hash(installer) + ")");
