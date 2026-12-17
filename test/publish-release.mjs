import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chmod, mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { execFile as execFileCallback, spawnSync } from "node:child_process";
import { promisify } from "node:util";

const execFile = promisify(execFileCallback);

const root = await mkdtemp(resolve(tmpdir(), "knotplane-site-release-"));
const script = fileURLToPath(new URL("../scripts/publish-release.mjs", import.meta.url));
const installer = resolve(root, "installer");
const output = resolve(root, "public");
const archive = resolve(root, "core.tar.gz");
const coreRef = "75f72623873567eadf525099f6b7c2a7ed0f9538";

async function createArchive(ref, destination) {
  const source = resolve(root, `core-${ref}`);
  await mkdir(source);
  await writeFile(resolve(source, "compose.yaml"), "services: {}\n");
  await execFile("tar", ["-czf", destination, "-C", root, basename(source)], { encoding: "utf8" });
}

try {
  await mkdir(installer);
  await writeFile(resolve(installer, "install.sh"), "#!/usr/bin/env bash\necho installer\n");
  await writeFile(resolve(installer, "knotplane-host"), "#!/usr/bin/env bash\necho host\n");
  await chmod(resolve(installer, "install.sh"), 0o755);
  await chmod(resolve(installer, "knotplane-host"), 0o755);
  await createArchive(coreRef, archive);

  const archiveSha256 = createHash("sha256").update(await readFile(archive)).digest("hex");
  const hostSha256 = createHash("sha256").update(await readFile(resolve(installer, "knotplane-host"))).digest("hex");
  const invocation = [
    script,
    "--installer-dir", installer,
    "--core-ref", coreRef,
    "--core-archive", archive,
    "--core-sha256", archiveSha256,
    "--output-dir", output,
  ];
  const result = spawnSync(process.execPath, invocation, { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);

  assert.equal(await readFile(resolve(output, "install.sh"), "utf8"), "#!/usr/bin/env bash\necho installer\n");
  assert.equal(await readFile(resolve(output, "releases", hostSha256, "knotplane-host"), "utf8"), "#!/usr/bin/env bash\necho host\n");
  assert.equal(
    await readFile(resolve(output, "releases", "stable.env"), "utf8"),
    [
      `KNOTPLANE_CORE_REF=${coreRef}`,
      `KNOTPLANE_CORE_SOURCE_URL=https://codeload.github.com/Knotplane/core/tar.gz/${coreRef}`,
      `KNOTPLANE_CORE_SOURCE_SHA256=${archiveSha256}`,
      `KNOTPLANE_HOST_COMMAND_URL=https://knotplane.tah5882.dev/releases/${hostSha256}/knotplane-host`,
      `KNOTPLANE_HOST_COMMAND_SHA256=${hostSha256}`,
      "",
    ].join("\n"),
  );

  const rejected = spawnSync(process.execPath, [...invocation.slice(0, -3), "0".repeat(64), "--output-dir", resolve(root, "invalid")], { encoding: "utf8" });
  assert.notEqual(rejected.status, 0, "a wrong Core archive digest must be rejected");
  assert.match(rejected.stderr, /does not match/);

  const otherRef = "0123456789abcdef0123456789abcdef01234567";
  const otherArchive = resolve(root, "other-core.tar.gz");
  const otherOutput = resolve(root, "other-output");
  await createArchive(otherRef, otherArchive);
  const otherSha256 = createHash("sha256").update(await readFile(otherArchive)).digest("hex");
  const wrongCommit = spawnSync(process.execPath, [
    script,
    "--installer-dir", installer,
    "--core-ref", coreRef,
    "--core-archive", otherArchive,
    "--core-sha256", otherSha256,
    "--output-dir", otherOutput,
  ], { encoding: "utf8" });
  assert.notEqual(wrongCommit.status, 0, "a matching digest from another Core commit must be rejected");
  assert.match(wrongCommit.stderr, /outside the expected/);
  await assert.rejects(readFile(resolve(otherOutput, "releases", "stable.env")), { code: "ENOENT" });
  process.stdout.write("release publishing test passed\n");
} finally {
  await rm(root, { recursive: true, force: true });
}
