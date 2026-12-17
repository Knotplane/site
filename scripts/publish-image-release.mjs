#!/usr/bin/env node

import { createHash } from "node:crypto";
import { chmod, link, lstat, mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { basename, dirname, resolve } from "node:path";

const SITE_ORIGIN = "https://knotplane.tah5882.dev";

function usage() {
  return `Usage: node scripts/publish-image-release.mjs \\
  --installer-dir ../installer \\
  --compose-file ../core/compose.release.yaml \\
  --version v0.1.0 \\
  --control-image ghcr.io/knotplane/control@sha256:... \\
  --agent-image ghcr.io/knotplane/agent@sha256:... \\
  --media-worker-image ghcr.io/knotplane/media-worker@sha256:... \\
  --output-dir /absolute/path/to/site-public

Writes the current prebuilt installer, a checksum-addressed host command and
Compose file, releases/<version>/images.env, and releases/images.env. Every image must be pinned by digest.`;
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

  const required = [
    "--installer-dir",
    "--compose-file",
    "--version",
    "--control-image",
    "--agent-image",
    "--media-worker-image",
    "--output-dir",
  ];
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

async function existingManifest(path) {
  try {
    const metadata = await lstat(path);
    if (metadata.isSymbolicLink() || !metadata.isFile()) fail("release manifest must be a regular file: " + path);
    return await readFile(path, "utf8");
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw error;
  }
}

async function pinManifest(path, contents) {
  const existing = await existingManifest(path);
  if (existing !== null) {
    if (existing !== contents) fail("refusing to replace an already published version manifest: " + path);
    return;
  }
  const temporary = resolve(dirname(path), "." + basename(path) + "." + process.pid + ".tmp");
  await writeFile(temporary, contents, { mode: 0o644, flag: "wx" });
  try {
    try { await link(temporary, path); }
    catch (error) {
      if (error?.code !== "EEXIST") throw error;
      if (await existingManifest(path) !== contents) fail("refusing to replace an already published version manifest: " + path);
    }
  } finally {
    await unlink(temporary);
  }
}

function validateImage(value, name) {
  const expected = `ghcr.io/knotplane/${name}@sha256:`;
  if (!value.startsWith(expected) || !isLowercaseHex(value.slice(expected.length), 64)) {
    fail(`--${name === "media-worker" ? "media-worker-image" : `${name}-image`} must be ${expected}<64 lowercase hexadecimal digest>`);
  }
}

async function main() {
  const arguments_ = parseArguments(process.argv.slice(2));
  const version = arguments_["--version"];
  if (!/^v[0-9]+\.[0-9]+\.[0-9]+$/.test(version)) {
    fail("--version must be a stable vMAJOR.MINOR.PATCH release");
  }

  validateImage(arguments_["--control-image"], "control");
  validateImage(arguments_["--agent-image"], "agent");
  validateImage(arguments_["--media-worker-image"], "media-worker");

  const installerDirectory = resolve(arguments_["--installer-dir"]);
  const outputDirectory = resolve(arguments_["--output-dir"]);
  const composeSource = resolve(arguments_["--compose-file"]);
  const installSource = resolve(installerDirectory, "install.sh");
  const hostSource = resolve(installerDirectory, "knotplane-host");

  await directory(installerDirectory, "--installer-dir");
  await regularFile(installSource, "installer install.sh");
  await regularFile(hostSource, "installer knotplane-host");
  await regularFile(composeSource, "--compose-file");

  const [installContents, hostContents, composeContents] = await Promise.all([
    readFile(installSource),
    readFile(hostSource),
    readFile(composeSource),
  ]);
  const hostSha256 = sha256(hostContents);
  const composeSha256 = sha256(composeContents);
  const hostDirectory = resolve(outputDirectory, "releases", hostSha256);
  const composeDirectory = resolve(outputDirectory, "releases", composeSha256);
  const manifest = [
    `KNOTPLANE_VERSION=${version}`,
    `KNOTPLANE_COMPOSE_SHA256=${composeSha256}`,
    `KNOTPLANE_CONTROL_IMAGE=${arguments_["--control-image"]}`,
    `KNOTPLANE_AGENT_IMAGE=${arguments_["--agent-image"]}`,
    `KNOTPLANE_MEDIA_WORKER_IMAGE=${arguments_["--media-worker-image"]}`,
    `KNOTPLANE_HOST_COMMAND_URL=${SITE_ORIGIN}/releases/${hostSha256}/knotplane-host`,
    `KNOTPLANE_HOST_COMMAND_SHA256=${hostSha256}`,
    "",
  ].join("\n");

  await directory(outputDirectory, "--output-dir", true);
  const releasesDirectory = resolve(outputDirectory, "releases");
  await directory(releasesDirectory, "release output directory", true);
  const stableManifestPath = resolve(releasesDirectory, "images.env");
  const currentStable = await existingManifest(stableManifestPath);
  if (currentStable?.split("\n").includes("KNOTPLANE_VERSION=" + version) && currentStable !== manifest) {
    fail("refusing to change the already published stable manifest for " + version);
  }
  const versionDirectory = resolve(releasesDirectory, version);
  await directory(versionDirectory, "versioned release directory", true);
  const versionManifestPath = resolve(versionDirectory, "images.env");
  const prior = await existingManifest(versionManifestPath);
  if (prior !== null && prior !== manifest) fail("refusing to replace an already published version manifest: " + version);
  await directory(hostDirectory, "checksum-addressed host command directory", true);
  await directory(composeDirectory, "checksum-addressed compose directory", true);

  await atomicWrite(resolve(outputDirectory, "install.sh"), installContents, 0o755);
  await atomicWrite(resolve(hostDirectory, "knotplane-host"), hostContents, 0o755);
  await atomicWrite(resolve(composeDirectory, "compose.release.yaml"), composeContents, 0o644);
  await pinManifest(versionManifestPath, manifest);
  await atomicWrite(stableManifestPath, manifest, 0o644);

  process.stdout.write([
    "Published prebuilt release files:",
    `  install: ${resolve(outputDirectory, "install.sh")}`,
    `  image manifest: ${resolve(releasesDirectory, "images.env")}`,
    `  host command: ${resolve(hostDirectory, "knotplane-host")}`,
    `  Compose: ${resolve(composeDirectory, "compose.release.yaml")}`,
    `  knotplane-host SHA-256: ${hostSha256}`,
    `  Compose SHA-256: ${composeSha256}`,
  ].join("\n"));
  process.stdout.write("\n");
}

main().catch((error) => {
  process.stderr.write(`publish-image-release: ${error.message}\n`);
  process.exitCode = 1;
});
