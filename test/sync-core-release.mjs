import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { assertImageIndex, imagesPublished, parseManifest } from "../scripts/sync-core-release.mjs";

const sample = readFileSync(new URL("../public/releases/v0.1.1/images.env", import.meta.url), "utf8");
test("only complete pinned Stable manifests with the fixed site host path are accepted", () => {
  assert.equal(parseManifest(sample).KNOTPLANE_VERSION, "v0.1.1");
  assert.throws(() => parseManifest(sample + "KNOTPLANE_VERSION=v2.0.0\n"), /Invalid image manifest/);
  assert.throws(() => parseManifest(sample.replace("v0.1.1", "v0.1.2-rc.1")), /Invalid image manifest version/);
  assert.throws(() => parseManifest(sample.replace("https://knotplane.tah5882.dev", "https://example.com")), /Invalid host/);
  assert.throws(() => parseManifest(sample.replace(/ghcr.io\/knotplane\/control@sha256:[a-f0-9]+/, "ghcr.io/knotplane/control:latest")), /Invalid image digest/);
});
test("only a successful tag push from the exact commit qualifies", () => {
  const metadata = { head_sha: "a".repeat(40), head_branch: "v0.1.2", event: "push", status: "completed", conclusion: "success" };
  assert.ok(imagesPublished(metadata, metadata.head_sha, "v0.1.2"));
  for (const bad of [{ head_sha: "b".repeat(40) }, { head_branch: "main" }, { event: "pull_request" }, { status: "in_progress" }, { conclusion: "failure" }]) {
    assert.ok(!imagesPublished({ ...metadata, ...bad }, metadata.head_sha, "v0.1.2"));
  }
});
test("requires both architectures and their attached manifests", () => {
  const x86 = "sha256:" + "a".repeat(64);
  const arm = "sha256:" + "b".repeat(64);
  const m = (architecture, digest) => ({ platform: { os: "linux", architecture }, digest });
  const a = (digest) => ({ annotations: { "vnd.docker.reference.type": "attestation-manifest", "vnd.docker.reference.digest": digest } });
  const manifests = [m("amd64", x86), m("arm64", arm), a(x86), a(arm)];
  assert.deepEqual([...assertImageIndex({ manifests }, "control")], [x86, arm]);
  assert.throws(() => assertImageIndex({ manifests: manifests.slice(0, 3) }, "control"), /linux\/arm64/);
  assert.throws(() => assertImageIndex({ manifests: manifests.slice(1) }, "control"), /linux\/amd64/);
});
