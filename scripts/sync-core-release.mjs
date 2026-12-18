import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isNewer, stableVersion } from "./sync-installer-release.mjs";

const repo = "Knotplane/core";
const api = "https://api.github.com/repos/" + repo;
const site = "https://knotplane.tah5882.dev";
const hex = /^[a-f0-9]{64}$/;
const commitPattern = /^[a-f0-9]{40}$/;
const hash = (data) => createHash("sha256").update(data).digest("hex");
const images = {
  KNOTPLANE_CONTROL_IMAGE: "control",
  KNOTPLANE_AGENT_IMAGE: "agent",
  KNOTPLANE_MEDIA_WORKER_IMAGE: "media-worker",
};
const keys = new Set(["KNOTPLANE_VERSION", "KNOTPLANE_COMPOSE_SHA256", ...Object.keys(images),
  "KNOTPLANE_HOST_COMMAND_URL", "KNOTPLANE_HOST_COMMAND_SHA256"]);

function requireThat(condition, message) {
  if (!condition) throw new Error(message);
}

export function parseManifest(data) {
  const result = Object.create(null);
  for (const line of data.toString("utf8").trimEnd().split("\n")) {
    const match = /^([A-Z_0-9]+)=([^\s]+)$/.exec(line);
    requireThat(match && keys.has(match[1]) && !Object.hasOwn(result, match[1]), "Invalid image manifest field");
    result[match[1]] = match[2];
  }
  requireThat(Object.keys(result).length === keys.size, "Incomplete image manifest");
  requireThat(stableVersion({ tag_name: result.KNOTPLANE_VERSION, draft: false, prerelease: false }), "Invalid image manifest version");
  const host = result.KNOTPLANE_HOST_COMMAND_SHA256;
  requireThat(hex.test(host) && hex.test(result.KNOTPLANE_COMPOSE_SHA256) &&
    result.KNOTPLANE_HOST_COMMAND_URL === `${site}/releases/${host}/knotplane-host`, "Invalid host or Compose checksum");
  for (const [key, name] of Object.entries(images)) {
    const prefix = `ghcr.io/knotplane/${name}@sha256:`;
    requireThat(result[key].startsWith(prefix) && hex.test(result[key].slice(prefix.length)), "Invalid image digest: " + name);
  }
  return result;
}

async function get(url, headers = {}) {
  const response = await fetch(url, {
    headers: { "User-Agent": "Knotplane-site-release-sync", ...headers }, signal: AbortSignal.timeout(24_000),
  });
  requireThat(response.ok, `${new URL(url).hostname}: HTTP ${response.status}`);
  return response;
}

async function lookup(path) {
  return (await get(api + path, { Accept: "application/vnd.github+json" })).json();
}

async function resolveTag(version) {
  let item = (await lookup("/git/ref/tags/" + version)).object;
  for (let i = 0; i < 4 && item?.type === "tag"; i++) {
    requireThat(commitPattern.test(item.sha), "Invalid tag object");
    item = (await lookup("/git/tags/" + item.sha)).object;
  }
  requireThat(item?.type === "commit" && commitPattern.test(item.sha), "Release tag does not point to a commit");
  return item.sha;
}

export function imagesPublished(run, sha, version) {
  return run?.head_sha === sha && run.head_branch === version && run.event === "push" &&
    run.status === "completed" && run.conclusion === "success";
}

export function assertImageIndex(index, name) {
  const builds = new Map((index.manifests ?? []).filter((m) => m.platform?.os === "linux" &&
    ["amd64", "arm64"].includes(m.platform.architecture)).map((m) => [m.platform.architecture, m.digest]));
  const witnesses = new Set((index.manifests ?? []).filter((m) =>
    m.annotations?.["vnd.docker.reference.type"] === "attestation-manifest"
  ).map((m) => m.annotations["vnd.docker.reference.digest"]));
  for (const arch of ["amd64", "arm64"]) {
    requireThat(/^sha256:[a-f0-9]{64}$/.test(builds.get(arch) ?? "") && witnesses.has(builds.get(arch)),
      "Image missing attested linux/" + arch + ": " + name);
  }
  return builds.values();
}

async function verifyImage(name, reference, version, sha) {
  const path = "knotplane/" + name;
  const base = "https://ghcr.io/v2/" + path;
  const { token } = await (await get("https://ghcr.io/token?" +
    new URLSearchParams({ service: "ghcr.io", scope: "repository:" + path + ":pull" }))).json();
  requireThat(typeof token === "string" && token.length, "Missing public registry token");
  const headers = { Authorization: "Bearer " + token, Accept:
    "application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json, application/vnd.oci.image.manifest.v1+json, application/vnd.docker.distribution.manifest.v2+json" };
  const raw = Buffer.from(await (await get(base + "/manifests/" + version, headers)).arrayBuffer());
  requireThat(reference === "ghcr.io/" + path + "@sha256:" + hash(raw), "Image tag does not match pinned digest: " + name);
  for (const digest of assertImageIndex(JSON.parse(raw.toString("utf8")), name)) {
    const rawManifest = Buffer.from(await (await get(base + "/manifests/" + digest, headers)).arrayBuffer());
    requireThat(digest === "sha256:" + hash(rawManifest), "Image manifest hash mismatch: " + name);
    const { config } = JSON.parse(rawManifest.toString("utf8"));
    requireThat(/^sha256:[a-f0-9]{64}$/.test(config?.digest), "Invalid image config digest");
    const rawConfig = Buffer.from(await (await get(base + "/blobs/" + config.digest, headers)).arrayBuffer());
    requireThat(config.digest === "sha256:" + hash(rawConfig), "Image config hash mismatch: " + name);
    const labels = JSON.parse(rawConfig.toString("utf8")).config?.Labels;
    requireThat(labels?.["org.opencontainers.image.revision"] === sha &&
      labels["org.opencontainers.image.version"] === version, "Image source metadata mismatch: " + name);
  }
}

function verifyPinnedFile(path, data) {
  if (!existsSync(path)) return;
  requireThat(lstatSync(path).isFile() && readFileSync(path).equals(data), "Refusing to overwrite immutable file: " + path);
}

function pin(path, data) {
  mkdirSync(resolve(path, ".."), { recursive: true });
  if (!existsSync(path)) writeFileSync(path, data, { flag: "wx" });
}

export async function syncLatest(root, expectedFingerprint = "") {
  const releases = join(root, "public/releases");
  const stable = join(releases, "images.env");
  const old = parseManifest(readFileSync(stable));
  const release = await lookup("/releases/latest");
  const version = stableVersion(release);
  if (!version || !isNewer(version, old.KNOTPLANE_VERSION)) return null;
  const sha = await resolveTag(version);
  const params = new URLSearchParams({ head_sha: sha, branch: version, event: "push", per_page: "10" });
  const { workflow_runs } = await lookup("/actions/workflows/publish-images.yml/runs?" + params);
  requireThat(workflow_runs?.some((run) => imagesPublished(run, sha, version)), "Core image publication has not succeeded for " + version);
  const asset = release.assets?.find((item) => item.name === "images.env" && item.state === "uploaded");
  requireThat(asset && /^sha256:[a-f0-9]{64}$/.test(asset.digest) && asset.size > 0 && asset.size <= 4096, "Missing checksummed image manifest");
  const manifestUrl = `https://github.com/${repo}/releases/download/${version}/images.env`;
  requireThat(asset.browser_download_url === manifestUrl, "Untrusted image manifest URL");
  const contents = Buffer.from(await (await get(manifestUrl)).arrayBuffer());
  requireThat(contents.length === asset.size && asset.digest === "sha256:" + hash(contents), "Image manifest did not match the published checksum");
  const current = parseManifest(contents);
  requireThat(current.KNOTPLANE_VERSION === version, "Manifest version does not match its release");
  requireThat(!expectedFingerprint || expectedFingerprint === sha + ":" + hash(contents), "Release changed after the smoke test");
  const host = join(releases, current.KNOTPLANE_HOST_COMMAND_SHA256, "knotplane-host");
  // The installer pipeline owns host code. Never copy new executable code from a Core release.
  requireThat(existsSync(host) && lstatSync(host).isFile() &&
    hash(readFileSync(host)) === current.KNOTPLANE_HOST_COMMAND_SHA256, "Host command has not been approved and published by the site");
  const compose = Buffer.from(await (await get(
    `https://raw.githubusercontent.com/${repo}/${sha}/compose.release.yaml`
  )).arrayBuffer());
  requireThat(hash(compose) === current.KNOTPLANE_COMPOSE_SHA256, "Compose checksum does not match the release");
  await Promise.all(Object.entries(images).map(([key, name]) => verifyImage(name, current[key], version, sha)));

  const versioned = join(releases, version, "images.env");
  const pinnedCompose = join(releases, current.KNOTPLANE_COMPOSE_SHA256, "compose.release.yaml");
  verifyPinnedFile(versioned, contents);
  verifyPinnedFile(pinnedCompose, compose);
  pin(pinnedCompose, compose);
  pin(versioned, contents);
  const temp = stable + ".tmp-" + process.pid;
  writeFileSync(temp, contents, { flag: "wx" });
  renameSync(temp, stable);
  return { version, fingerprint: sha + ":" + hash(contents), compose: pinnedCompose, manifest: versioned };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  syncLatest(resolve(fileURLToPath(new URL("..", import.meta.url))), process.argv[2])
    .then((result) => console.log(JSON.stringify(result)))
    .catch((error) => { console.error(error.message); process.exitCode = 1; });
}
