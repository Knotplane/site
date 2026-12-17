import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chmod, mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const root = await mkdtemp(resolve(tmpdir(), "knotplane-site-image-release-"));
const script = fileURLToPath(new URL("../scripts/publish-image-release.mjs", import.meta.url));
const installer = resolve(root, "installer");
const output = resolve(root, "public");
const compose = resolve(root, "compose.release.yaml");
const digest = "a".repeat(64);
const version = "v0.1.0";

function image(name) {
  return `ghcr.io/knotplane/${name}@sha256:${digest}`;
}

try {
  await mkdir(installer);
  await writeFile(resolve(installer, "install.sh"), "#!/usr/bin/env bash\necho installer\n");
  await writeFile(resolve(installer, "knotplane-host"), "#!/usr/bin/env bash\necho host\n");
  await chmod(resolve(installer, "install.sh"), 0o755);
  await chmod(resolve(installer, "knotplane-host"), 0o755);
  await writeFile(compose, "name: knotplane\nservices: {}\n");

  const hostContents = await readFile(resolve(installer, "knotplane-host"));
  const composeContents = await readFile(compose);
  const hostSha256 = createHash("sha256").update(hostContents).digest("hex");
  const composeSha256 = createHash("sha256").update(composeContents).digest("hex");
  const invocation = [
    script,
    "--installer-dir", installer,
    "--compose-file", compose,
    "--version", version,
    "--control-image", image("control"),
    "--agent-image", image("agent"),
    "--media-worker-image", image("media-worker"),
    "--output-dir", output,
  ];
  const result = spawnSync(process.execPath, invocation, { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);

  assert.equal(await readFile(resolve(output, "install.sh"), "utf8"), "#!/usr/bin/env bash\necho installer\n");
  assert.equal(await readFile(resolve(output, "releases", hostSha256, "knotplane-host"), "utf8"), "#!/usr/bin/env bash\necho host\n");
  assert.equal(await readFile(resolve(output, "releases", composeSha256, "compose.release.yaml"), "utf8"), "name: knotplane\nservices: {}\n");
  assert.equal(
    await readFile(resolve(output, "releases", "images.env"), "utf8"),
    [
      `KNOTPLANE_VERSION=${version}`,
      `KNOTPLANE_COMPOSE_SHA256=${composeSha256}`,
      `KNOTPLANE_CONTROL_IMAGE=${image("control")}`,
      `KNOTPLANE_AGENT_IMAGE=${image("agent")}`,
      `KNOTPLANE_MEDIA_WORKER_IMAGE=${image("media-worker")}`,
      `KNOTPLANE_HOST_COMMAND_URL=https://knotplane.tah5882.dev/releases/${hostSha256}/knotplane-host`,
      `KNOTPLANE_HOST_COMMAND_SHA256=${hostSha256}`,
      "",
    ].join("\n"),
  );

  const archive = resolve(output, "releases", version, "images.env");
  const stable = resolve(output, "releases", "images.env");
  const original = await readFile(stable, "utf8");
  assert.equal(await readFile(archive, "utf8"), original);
  const republish = spawnSync(process.execPath, invocation, { encoding: "utf8" });
  assert.equal(republish.status, 0, republish.stderr);
  const nextArgs = [...invocation];
  const nextVersion = "v99.99.99";
  nextArgs[nextArgs.indexOf("--version") + 1] = nextVersion;
  const next = spawnSync(process.execPath, nextArgs, { encoding: "utf8" });
  assert.equal(next.status, 0, next.stderr);
  assert.equal(await readFile(archive, "utf8"), original);
  assert.match(await readFile(stable, "utf8"), /KNOTPLANE_VERSION=v99.99.99/);
  const changedArgs = [...invocation];
  changedArgs[changedArgs.indexOf("--control-image") + 1] = "ghcr.io/knotplane/control@sha256:" + "f".repeat(64);
  const changed = spawnSync(process.execPath, changedArgs, { encoding: "utf8" });
  assert.notEqual(changed.status, 0);
  assert.match(changed.stderr, /already published version manifest/);
  assert.equal(await readFile(archive, "utf8"), original);

  const mutableTag = spawnSync(process.execPath, [
    script,
    "--installer-dir", installer,
    "--compose-file", compose,
    "--version", version,
    "--control-image",
    "ghcr.io/knotplane/control:v0.1.0",
    "--agent-image", image("agent"),
    "--media-worker-image", image("media-worker"),
    "--output-dir", resolve(root, "invalid"),
  ], { encoding: "utf8" });
  assert.notEqual(mutableTag.status, 0, "a mutable image tag must be rejected");
  assert.match(mutableTag.stderr, /sha256/);
  await assert.rejects(readFile(resolve(root, "invalid", "releases", "images.env")), { code: "ENOENT" });

  const legacyScript = fileURLToPath(new URL("../scripts/publish-release.mjs", import.meta.url));
  const legacy = spawnSync(process.execPath, [
    legacyScript,
    "--installer-dir", installer,
    "--core-ref", "75f72623873567eadf525099f6b7c2a7ed0f9538",
    "--core-archive", compose,
    "--core-sha256", createHash("sha256").update(composeContents).digest("hex"),
    "--output-dir", output,
  ], { encoding: "utf8" });
  assert.notEqual(legacy.status, 0, "legacy publisher must not replace a prebuilt installer");
  assert.match(legacy.stderr, /refusing to replace install\.sh/);
  assert.equal(await readFile(resolve(output, "install.sh"), "utf8"), "#!/usr/bin/env bash\necho installer\n");

  process.stdout.write("prebuilt image release publishing test passed\n");
} finally {
  await rm(root, { recursive: true, force: true });
}
