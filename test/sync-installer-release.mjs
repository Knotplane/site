import test from "node:test";
import assert from "node:assert/strict";
import { stableVersion, isNewer, testedOnMain } from "../scripts/sync-installer-release.mjs";

test("only numbered, non-draft stable releases are accepted", () => {
  const ready = { tag_name: "v1.2.3", draft: false, prerelease: false };
  assert.equal(stableVersion(ready), "v1.2.3");
  assert.equal(stableVersion(null), null);
  assert.equal(stableVersion({ ...ready, draft: true }), null);
  assert.equal(stableVersion({ ...ready, prerelease: true }), null);
  assert.equal(stableVersion({ ...ready, tag_name: "v1.2.3-rc.1" }), null);
});
test("never downgrade or re-promote a release", () => {
  assert.equal(isNewer("v1.10.0", "v1.9.9"), true);
  assert.equal(isNewer("v1.9.9", "v1.10.0"), false);
  assert.equal(isNewer("v1.9.9", "v1.9.9"), false);
});
test("checks must belong to the exact released SHA on main", () => {
  const r = { head_sha: "right", head_branch: "main", event: "push", status: "completed", conclusion: "success" };
  assert.equal(testedOnMain([r], "right"), true);
  assert.equal(testedOnMain([r], "wrong"), false);
  assert.equal(testedOnMain([{ ...r, event: "pull_request" }], "right"), false);
  assert.equal(testedOnMain([{ ...r, head_branch: "work" }], "right"), false);
  assert.equal(testedOnMain([{ ...r, conclusion: "failure" }], "right"), false);
});
