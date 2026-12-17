import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const guide = await readFile(fileURLToPath(new URL("../src/documents/guide.mdx", import.meta.url)), "utf8");
const page = await readFile(fileURLToPath(new URL("../src/pages/docs/index.astro", import.meta.url)), "utf8");

assert.match(guide, /id="install"/);
assert.match(guide, /id="quickstart"/);
assert.match(guide, /Ubuntu 24\.04/);
assert.match(guide, /ssh -L 4310:127\.0\.0\.1:4310 ubuntu@203\.0\.113\.10/);
assert.match(guide, /curl -fsSL https:\/\/knotplane\.tah5882\.dev\/install\.sh \| sudo bash/);
assert.match(guide, /sudo knotplane-host setup-token/);
assert.match(guide, /href="http:\/\/localhost:4310"/);
assert.match(guide, /sudo knotplane-host update/);
assert.match(guide, /data-copy-command="curl -fsSL https:\/\/knotplane\.tah5882\.dev\/install\.sh \| sudo bash"/);
assert.match(guide, /curl --fail --show-error --location/);
assert.match(guide, /管理者パスワードを設定する/);
assert.doesNotMatch(guide, /別のターミナルでVPSへSSH接続する/);
assert.match(guide, /同じターミナルでインストールする/);
assert.doesNotMatch(guide, /上のコマンドを実行/);
assert.doesNotMatch(guide, /新しいinstallerを一度実行してGHCR方式へ移行/);
assert.match(guide, /Migrating-an-existing-source-installation/i);
assert.match(guide, /既存のsource-releaseへ再実行すると、既存ファイルを保護するため停止/);
assert.match(page, /navigator\.clipboard\?\.writeText/);
assert.match(page, /コピーできません。コマンドを選択してコピーしてください。/);

process.stdout.write("guided install document test passed\n");
