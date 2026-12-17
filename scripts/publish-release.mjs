#!/usr/bin/env node

import { createHash } from "node:crypto";
import { execFile as execFileCallback } from "node:child_process";
import { lstat, mkdir, readFile, rename, writeFile, chmod } from "node:fs/promises";
import { basename, dirname, resolve } from "node:path";
import { promisify } from "node:util";

const SITE_ORIGIN = "https://knotplane.tah5882.dev";
const CORE_ARCHIVE_ORIGIN = "https://codeload.github.com/Knotplane/core/tar.gz";
const execFile = promisify(execFileCallback);

function usage() {
  return `Usage: node scripts/publish-release.mjs \\
  --installer-dir ../installer \\
  --core-ref FULL_GIT_COMMIT \\
  --core-archive /absolute/path/to/core.tar.gz \\
  --core-sha256 ARCHIVE_SHA256 \\
  --output-dir /absolute/path/to/site-public

Copies a checked-out installer, verifies the Core archive digest, and writes:
  install.sh
  releases/stable.env
  releases/<knotplane-host-sha256>/knotplane-host`;
}

function fail(message) {
  throw new Error(message);
}

function sha256(contents) {
  return createHash("sha256").update(contents).digest("hex");
}

function isLowercaseHex(value, length) {
  return new RegExp(`^[a-f0-9]{${length}}$`).test(value);
}

function parseArguments(argv) {
  const values = new Map();
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--help") {
      process.stdout.write(`${usage()}\n`);
      process.exit(0);
    }
    if (!argument.startsWith("--")) fail(`unknown argument: ${argument}`);
    const value = argv[index + 1];
    if (!value || value.startsWith("--")) fail(`missing value for ${argument}`);
    if (values.has(argument)) fail(`duplicate argument: ${argument}`);
    values.set(argument, value);
    index += 1;
  }

  const required = ["--installer-dir", "--core-ref", "--core-archive", "--core-sha256", "--output-dir"];
  for (const argument of required) {
    if (!values.has(argument)) fail(`missing required argument: ${argument}`);
  }
  return Object.fromEntries(values);
}

async function regularFile(path, label) {
  let metadata;
  try {
    metadata = await lstat(path);
  } catch {
    fail(`${label} does not exist: ${path}`);
  }
  if (metadata.isSymbolicLink() || !metadata.isFile()) fail(`${label} must be a regular file: ${path}`);
}

async function directory(path, label, create = false) {
  try {
    const metadata = await lstat(path);
    if (metadata.isSymbolicLink() || !metadata.isDirectory()) fail(`${label} must be a real directory: ${path}`);
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
    if (!create) fail(`${label} does not exist: ${path}`);
    await mkdir(path, { recursive: true });
  }
}

async function atomicWrite(destination, contents, mode) {
  const temporary = resolve(dirname(destination), `.${basename(destination)}.${process.pid}.tmp`);
  await writeFile(temporary, contents, { mode });
  await chmod(temporary, mode);
  await rename(temporary, destination);
}

async function validateCoreArchive(archive, coreRef) {
  let stdout;
  try {
    ({ stdout } = await execFile("tar", ["--list", "--gzip", "--file", archive], {
      encoding: "utf8",
      maxBuffer: 16 * 1024 * 1024,
    }));
  } catch (error) {
    fail(`could not list Core archive safely: ${error.message}`);
  }

  const expectedRoot = `core-${coreRef}/`;
  const entries = stdout.split("\n").filter(Boolean);
  if (entries.length === 0) fail("Core archive must not be empty");

  for (const entry of entries) {
    if (!entry.startsWith(expectedRoot)) {
      fail(`Core archive entry is outside the expected ${expectedRoot} root: ${entry}`);
    }
    const relative = entry.slice(expectedRoot.length);
    if (!relative) continue;
    const segments = relative.replace(/\/$/, "").split("/");
    if (relative.startsWith("/") || relative.includes("\\") || segments.some((segment) => segment === "" || segment === "." || segment === "..")) {
      fail(`Core archive contains an unsafe entry: ${entry}`);
    }
  }
}

async function main() {
  const arguments_ = parseArguments(process.argv.slice(2));
  const coreRef = arguments_["--core-ref"];
  const coreSha256 = arguments_["--core-sha256"];
  if (!isLowercaseHex(coreRef, 40) && !isLowercaseHex(coreRef, 64)) {
    fail("--core-ref must be a 40- or 64-character lowercase Git commit ID");
  }
  if (!isLowercaseHex(coreSha256, 64)) fail("--core-sha256 must be a 64-character lowercase SHA-256 digest");

  const installerDirectory = resolve(arguments_["--installer-dir"]);
  const outputDirectory = resolve(arguments_["--output-dir"]);
  const coreArchive = resolve(arguments_["--core-archive"]);
  const installSource = resolve(installerDirectory, "install.sh");
  const hostSource = resolve(installerDirectory, "knotplane-host");

  await directory(installerDirectory, "--installer-dir");
  await regularFile(installSource, "installer install.sh");
  await regularFile(hostSource, "installer knotplane-host");
  await regularFile(coreArchive, "--core-archive");

  try {
    await regularFile(resolve(outputDirectory, "releases", "images.env"), "prebuilt image manifest");
    fail("refusing to replace install.sh for a prebuilt release; use publish-image-release.mjs");
  } catch (error) {
    if (error?.message?.startsWith("prebuilt image manifest does not exist")) {
      // Legacy source releases may continue updating stable.env until the
      // prebuilt release publisher takes ownership of install.sh.
    } else if (error instanceof Error) {
      throw error;
    }
  }

  const coreArchiveContents = await readFile(coreArchive);
  const actualCoreSha256 = sha256(coreArchiveContents);
  if (actualCoreSha256 !== coreSha256) {
    fail(`--core-sha256 does not match ${coreArchive} (got ${actualCoreSha256})`);
  }
  await validateCoreArchive(coreArchive, coreRef);

  const installContents = await readFile(installSource);
  const hostContents = await readFile(hostSource);
  const hostSha256 = sha256(hostContents);
  const releaseDirectory = resolve(outputDirectory, "releases", hostSha256);
  const manifest = [
    `KNOTPLANE_CORE_REF=${coreRef}`,
    `KNOTPLANE_CORE_SOURCE_URL=${CORE_ARCHIVE_ORIGIN}/${coreRef}`,
    `KNOTPLANE_CORE_SOURCE_SHA256=${coreSha256}`,
    `KNOTPLANE_HOST_COMMAND_URL=${SITE_ORIGIN}/releases/${hostSha256}/knotplane-host`,
    `KNOTPLANE_HOST_COMMAND_SHA256=${hostSha256}`,
    "",
  ].join("\n");

  await directory(outputDirectory, "--output-dir", true);
  const releasesDirectory = resolve(outputDirectory, "releases");
  await directory(releasesDirectory, "release output directory", true);
  await directory(releaseDirectory, "checksum-addressed host command directory", true);

  await atomicWrite(resolve(outputDirectory, "install.sh"), installContents, 0o755);
  await atomicWrite(resolve(releaseDirectory, "knotplane-host"), hostContents, 0o755);
  await atomicWrite(resolve(releasesDirectory, "stable.env"), manifest, 0o644);

  process.stdout.write([
    "Published release files:",
    `  install: ${resolve(outputDirectory, "install.sh")}`,
    `  manifest: ${resolve(releasesDirectory, "stable.env")}`,
    `  host command: ${resolve(releaseDirectory, "knotplane-host")}`,
    `  Core archive SHA-256: ${actualCoreSha256}`,
    `  knotplane-host SHA-256: ${hostSha256}`,
  ].join("\n"));
  process.stdout.write("\n");
}

main().catch((error) => {
  process.stderr.write(`publish-release: ${error.message}\n`);
  process.exitCode = 1;
});
