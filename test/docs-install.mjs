import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const guide = await readFile(fileURLToPath(new URL("../src/documents/guide.mdx", import.meta.url)), "utf8");
const page = await readFile(fileURLToPath(new URL("../src/layouts/DocsLayout.astro", import.meta.url)), "utf8");
const navigation = await readFile(fileURLToPath(new URL("../src/lib/docs-navigation.ts", import.meta.url)), "utf8");

assert.match(guide, /id="install"/);
assert.match(guide, /id="vm-hosts">macOS・Windows/);
assert.match(guide, /macOS[^\n]+ローカル Docker Desktop[^\n]+Apple silicon[^\n]+ARM64/);
assert.match(guide, /bash -s -- --vm`/);
assert.match(guide, /<code>yes<\/code> と入力するまでインストールは始まりません/);
assert.match(guide, /端末を介さないスクリプトでは/);
assert.match(guide, /bash -s -- --existing-docker --check/);
assert.match(guide, /bash -s -- --existing-docker$/m);
assert.match(guide, /Windows Server（Hyper-V）/);
assert.match(guide, /Windows 10\/11 の Docker Desktop（WSL 2）は上記とは別の構成/);
assert.match(guide, /id="quickstart"/);
assert.match(guide, /Ubuntu 24\.04/);
assert.match(guide, /<h2>インストール<\/h2>/);
assert.match(guide, /公開IPv4/);
assert.match(guide, /TCP 80と443/);
assert.match(guide, /ssh -L 4310:127\.0\.0\.1:4310 ubuntu@203\.0\.113\.10/);
assert.match(guide, /curl -fsSL https:\/\/knotplane\.tah5882\.dev\/install\.sh \| sudo bash/);
assert.match(guide, /sudo knotplane-host setup-url/);
assert.match(guide, /sudo bash -s -- --local-only/);
assert.match(guide, /curl -fsSL https:\/\/knotplane\.tah5882\.dev\/install\.sh \| sudo bash -s -- --public-ip 203\.0\.113\.10/);
assert.doesNotMatch(guide, /sudo knotplane-host setup-token/);
assert.match(guide, /HTTPSのセットアップURL/);
assert.match(guide, /http:\/\/localhost:4310/);
assert.match(guide, /証明書の準備中はローカルURLだけが表示されます/);
assert.match(guide, /未使用の同じセットアップ情報を含むURLだけを再表示/);
assert.match(guide, /登録後は通常のログインURLを使い/);
assert.doesNotMatch(guide, /href="http:\/\/localhost:4310"/);
assert.match(guide, /sudo knotplane-host update/);
assert.match(guide, /data-copy-command="curl -fsSL https:\/\/knotplane\.tah5882\.dev\/install\.sh \| sudo bash"/);
assert.match(guide, /curl --fail --show-error --location/);
assert.match(guide, /管理者を登録する/);
assert.doesNotMatch(guide, /VPSへインストールする/);
assert.doesNotMatch(guide, /自分のPCでVPSへ接続する/);
assert.doesNotMatch(guide, /SSH接続ができたら/);
assert.match(guide, /公開IPを使わない場合、またはSSHだけで管理する場合/);
assert.ok(
  guide.indexOf("curl -fsSL https://knotplane.tah5882.dev/install.sh | sudo bash") < guide.indexOf("ssh -L 4310:127.0.0.1:4310"),
  "the installer command must appear before optional SSH forwarding",
);
assert.match(navigation, /\["install", "インストール"\]/);
assert.doesNotMatch(guide, /新しいinstallerを一度実行してGHCR方式へ移行/);
assert.match(guide, /Migrating-an-existing-source-installation/i);
assert.match(guide, /既存のsource-releaseへ再実行すると、既存ファイルを保護するため停止/);
assert.match(page, /navigator\.clipboard\?\.writeText/);
assert.match(page, /コピーできません。コマンドを選択してコピーしてください。/);

process.stdout.write("guided install document test passed\n");
