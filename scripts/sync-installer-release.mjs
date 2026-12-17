import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";

const repo = "Knotplane/installer";
const versionPattern = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const shaPattern = /^[a-f0-9]{40}$/;

export function stableVersion(release) {
  if (!release || release.draft !== false || release.prerelease !== false) return null;
  return versionPattern.test(release.tag_name ?? "") ? release.tag_name : null;
}

export function isNewer(candidate, current) {
  const a = versionPattern.exec(candidate);
  const b = versionPattern.exec(current);
  if (!a || !b) throw new Error("Expected stable installer tags in vX.Y.Z format");
  for (let i = 1; i <= 3; i++) {
    if (BigInt(a[i]) !== BigInt(b[i])) return BigInt(a[i]) > BigInt(b[i]);
  }
  return false;
}

export function testedOnMain(runs, sha) {
  return Array.isArray(runs) && runs.some((run) =>
    run.head_sha === sha && run.head_branch === "main" &&
    run.event === "push" && run.status === "completed" && run.conclusion === "success"
  );
}

async function api(path, optional = false) {
  const headers = { Accept: "application/vnd.github+json" };
  if (process.env.GH_TOKEN) headers.Authorization = "Bearer " + process.env.GH_TOKEN;
  const response = await fetch("https://api.github.com/repos/" + repo + path, {
    headers, signal: AbortSignal.timeout(20_000)
  });
  if (optional && response.status === 404) return null;
  if (!response.ok) throw new Error("GitHub release lookup failed: HTTP " + response.status);
  return response.json();
}

async function main() {
  const [checkout] = process.argv.slice(2);
  if (!checkout) throw new Error("Usage: node scripts/sync-installer-release.mjs <installer-checkout>");
  const release = await api("/releases/latest", true);
  const next = stableVersion(release);
  if (!next) return console.log("No stable installer release to promote.");

  const lock = new URL("../installer-release.json", import.meta.url);
  const current = JSON.parse(readFileSync(lock, "utf8"));
  if (current.tag && !isNewer(next, current.tag)) return console.log("Installer release unchanged: " + current.tag);

  const git = (...args) => execFileSync("git", ["-C", checkout, ...args], { encoding: "utf8" }).trim();
  if (git("remote", "get-url", "origin") !== "https://github.com/" + repo + ".git") {
    throw new Error("Installer checkout does not point to " + repo);
  }
  const sha = git("rev-parse", "--verify", "refs/tags/" + next + "^{commit}");
  if (!shaPattern.test(sha)) throw new Error("Invalid installer commit");
  git("merge-base", "--is-ancestor", sha, "refs/remotes/origin/main");
  if (!shaPattern.test(current.commit)) throw new Error("Invalid current installer commit in lock file");
  git("merge-base", "--is-ancestor", current.commit, sha);
  const path = "/actions/workflows/test.yml/runs?" + new URLSearchParams({
    head_sha: sha, branch: "main", event: "push", per_page: "10"
  });
  const { workflow_runs } = await api(path);
  if (!testedOnMain(workflow_runs, sha)) {
    throw new Error("Stable release " + next + " has no passing Test installer run on main for " + sha);
  }

  const promote = fileURLToPath(new URL("./promote-installer.mjs", import.meta.url));
  execFileSync(process.execPath, [promote, checkout, sha], { stdio: "inherit" });
  const sha256 = createHash("sha256").update(readFileSync(new URL("../public/install.sh", import.meta.url))).digest("hex");
  writeFileSync(lock, JSON.stringify({ tag: next, commit: sha, sha256 }, null, 2) + "\n");
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => { console.error(error.message); process.exitCode = 1; });
}
