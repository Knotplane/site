# Knotplane site

Knotplane のホームページとドキュメントを置く静的サイトです。

Astroで静的HTMLを生成します。ソースは `src/`、公開アセットは `public/`、成果物は `dist/` に出力されます。

## ローカルで見る

Node.js 22.23.4 以上と npm 9.6.5 以上を使用します。

```bash
npm ci
npm run dev
```

ブラウザで表示されたローカルURLを開きます。`npm run build` で静的サイトを生成し、`npm run preview` で成果物を確認できます。

`npm run test:build-dependencies` は、静的生成時に使うSVG最適化とCSSセレクタ解析の互換性を確認します。`css-what` は今回の監査指摘に対応するため、SVGOの依存範囲で `8.1.0` に固定しています。

## `/docs/` を確認する

開発サーバーで `/docs/` を開くと、導入後の最初のサービス作成、GitHub連携、Environment、Bindings、Platform機能、運用までの利用ガイドを確認できます。本文は `src/documents/` に分割し、`src/pages/docs/index.astro` が一つのページとして順に表示します。

ドキュメントの構造とインストール案内は次で確認できます。

```bash
npm run test:docs-install
npm run test:docs-usage
```

`test:docs-usage` は目次、章番号、従来のアンカー、各章の読み込みを検査します。最終的な見た目とリンクは `npm run preview` で `/docs/` を開いて確認してください。

## インストール

Knotplane はApache-2.0で公開しています。v0.1.1以降の新規公開インストールには、Ubuntu 24.04（AMD64 / ARM64）、公開IPv4、他のプロセスが使っていないTCP 80と443、外部から届くその二つのportが必要です。最初の操作は次の一コマンドです。

```bash
curl -fsSL https://knotplane.tah5882.dev/install.sh | sudo bash
```

Docker、Traefik、Let's EncryptのHTTPS証明書、完成済みのKnotplaneイメージを取得して起動します。対話的に実行すると、信頼できる証明書の準備後に公開IPv4のHTTPSセットアップURLと、サーバー上の`http://localhost:4310`がターミナルへ表示されます。証明書の準備中はローカルURLだけです。URLには一度だけ使えるセットアップ情報が含まれるので共有や記録をせず、12文字以上の管理者パスワードを設定します。別のPCからは公開IPv4のHTTPS URLを使い、ローカルURLはサーバー自身かSSHトンネル経由で開きます。登録後は通常のログインURLを使います。任意の管理画面用ドメインは、あらかじめVPSの公開IPへAレコードを向けてから設定します。

TCP 80と443を公開できない環境では、ローカル専用で導入できます。

```bash
curl -fsSL https://knotplane.tah5882.dev/install.sh | sudo bash -s -- --local-only
```

別のPCからローカル専用の管理画面を開くときはSSHトンネルを使います。

```bash
ssh -L 4310:127.0.0.1:4310 ubuntu@203.0.113.10
```

NAT内のVPSで公開IPv4を自動取得できない場合は、通常の公開インストールで外部から見えるIPv4を明示します。IPアドレスは実際の公開IPv4へ置き換えてください。

```bash
curl -fsSL https://knotplane.tah5882.dev/install.sh | sudo bash -s -- --public-ip 203.0.113.10
```

公式installerの内容を確認してから実行する場合は、次の手順を使えます。

```bash
curl --fail --show-error --location --proto '=https' --tlsv1.2 \
  https://knotplane.tah5882.dev/install.sh \
  --output /tmp/knotplane-install.sh
less /tmp/knotplane-install.sh
sudo bash /tmp/knotplane-install.sh
```

インストーラーのソース・検証手順は[GitHubのinstaller](https://github.com/Knotplane/installer)、更新・ロールバックなどの手順は[host operations](https://github.com/Knotplane/installer/blob/main/OPERATIONS.md)を参照してください。

## Cloudflare へ公開する

静的な Astro ページと配布ファイルは Workers Static Assets から配信します。公開ドキュメントを検索・取得する `/mcp` だけは Astro の Cloudflare アダプターで実行します。検索対象はビルド時に生成する6つの公開ガイドの索引のみで、KV、環境変数、認証やサーバー操作は不要です。Cloudflare CLI (`cf`) が生成した Build Output をそのまま公開します。Worker 名と唯一の公開ドメインは [`cloudflare.config.ts`](./cloudflare.config.ts) に固定してあり、アカウント ID、ゾーン ID、認証情報はリポジトリに含めません。

```bash
npm run cf:build
npm run cf:deploy:dry-run
npm run cf:deploy
```

`cf:build` は `.cloudflare/output/v1/` を生成し、`cf:deploy` は `--prebuilt` でその成果物だけを公開します。`--dry-run` はビルド済みアセットと設定を検証するだけで、アップロードやドメイン変更を行いません。

`public/_headers` は `/install.sh`、各release manifest、`knotplane-host`、Compose定義を `text/plain; charset=utf-8` と `Cache-Control: no-store, no-cache, must-revalidate, max-age=0` で配信します。インストーラーの検証済み完成物だけを `public/install.sh` に配置してください。

## インストーラーだけを更新する

`/install.sh` は `installer/main` の生ファイルを参照せず、このサイトの検証済みコピーを返します。インストーラーだけを更新するときは、CI が通ったコミットの完全な SHA を指定し、公開候補を生成します。

```bash
git -C ../installer fetch origin main
node scripts/promote-installer.mjs ../installer <確認済みのコミットSHA>
```

この手順は現在の `releases/images.env` に記載したホストコマンドと、指定コミットのホストコマンドが一致する場合のみ、配布スクリプトを書き換えます。異なる場合は下の GHCR リリース手順でセットとして更新してください。候補をテストしてからサイトをビルド・公開し、公開 URL の SHA-256 をコンソールの出力と比較してください。

### 公開済みの最新版への自動追従

`Knotplane/installer` で、このリポジトリとは別のインストーラー用に `vX.Y.Z` の GitHub Release を公開します。タグは `main` 上で `Test installer` が通ったコミットを指すようにしてください。ドラフト・プレリリース・過去版は配布しません。

[Follow stable installer releases](https://github.com/Knotplane/site/actions/workflows/follow-installer-releases.yml) が定期的に確認し、Docker イメージの manifest と互換性がある場合だけ、元コミットと SHA-256 を記録してサイトの `main` を更新します。Cloudflare Workers Builds がそのコミットをデプロイします。今すぐ確認したい場合は Actions から手動実行できます。スクリプト本文は利用者のインストール時に GitHub から取り直さず、Cloudflare の静的配布のままです。

## 本体のバージョンを固定する

Linux 内で、取得・確認したインストーラーに `--version v0.1.1` を渡すと、その版の `/releases/v0.1.1/images.env` を利用します。指定なしの場合は最新の検証済み安定版を利用します。固定版のマニフェストは上書きしません。公開版と変更点は [Core の GitHub Releases](https://github.com/Knotplane/core/releases) を参照してください。

### Coreの安定版を自動公開する

[Follow stable Core releases](https://github.com/Knotplane/site/actions/workflows/follow-core-releases.yml) は、Coreで安定版を公開すると定期的に確認します。イメージ公開Actionsの成功、添付manifestとComposeのSHA-256、3イメージのAMD64／ARM64・コミットを検証し、使い捨てのDockerでControlとAgentが起動した場合だけ、版指定用と既定配布用のmanifestを更新します。検証失敗時、またはCoreの公開版が現在の配布版より古い場合は更新されません。必要ならActionsから手動実行もできます。

この処理は `install.sh` や既存ホストの状態を変更しません。新しいhost commandが必要な場合は、先にレビュー済みの内容をサイトにchecksum付きで配置してください。

## GHCRイメージの配布ファイルを生成する

通常のリリースは、GitHub Container Registryに公開済みのControl、Agent、media-workerを使います。manifestには可変のタグではなく各イメージの`sha256` digestを書き込み、VPSはその完成品をpullするだけです。VPS上でKnotplane本体をビルドしません。

公開前に、同じrelease tagでGHCRへ公開された3つのdigestを確認してから実行します。`compose.release.yaml`とhost commandも内容のSHA-256をURLに含めて配布します。

```bash
node scripts/publish-image-release.mjs \
  --installer-dir ../installer \
  --compose-file ../core/compose.release.yaml \
  --version v0.1.0 \
  --control-image ghcr.io/knotplane/control@sha256:CONTROL_DIGEST \
  --agent-image ghcr.io/knotplane/agent@sha256:AGENT_DIGEST \
  --media-worker-image ghcr.io/knotplane/media-worker@sha256:MEDIA_WORKER_DIGEST \
  --output-dir "$PWD/public"
```

出力は`install.sh`、厳密に7キーの`releases/images.env`、およびSHA-256アドレス付きの`knotplane-host`と`compose.release.yaml`です。`images.env`が存在する公開先に対して従来のsource-release生成スクリプトを実行すると停止します。GHCR方式のinstallerを古いsource-releaseの`install.sh`で上書きしないためです。

更新は、manifestを再取得してから次で行います。

```bash
sudo knotplane-host update
```

このinstallerは新しいVPSへの導入用です。既存のsource-releaseで導入済みのホストに再実行すると、既存のKnotplaneファイルを保護するため停止します。移行する場合は、[host operationsの移行手順](https://github.com/Knotplane/installer/blob/main/OPERATIONS.md#migrating-an-existing-source-installation)で検証済みのhost commandへ置き換えてから、`sudo knotplane-host update`を実行してください。source-releaseは残るため、`sudo knotplane-host rollback`で以前のreleaseへ戻せます。

## 旧source-releaseの配布ファイルを生成する

公開前に、Coreの固定コミットから作成したアーカイブを確認し、siteの隣にcheckoutした `installer` から配布物を生成します。スクリプトはNode.js標準機能だけを使い、アーカイブのSHA-256とtarのrootディレクトリ（`core-<commit>/`）が引数のcommitと一致しない場合は何も公開先へ書き込みません。

```bash
node scripts/publish-release.mjs \
  --installer-dir ../installer \
  --core-ref 75f72623873567eadf525099f6b7c2a7ed0f9538 \
  --core-archive /absolute/path/to/core-release.tgz \
  --core-sha256 8297b50bda85003aa58091ca25f5f1807cef2430fca8e0a4f2112f47ca4368df \
  --output-dir /absolute/path/to/site-public
```

この経路はすでに導入済みのsource-release用の`stable.env`を維持するためだけに残しています。`images.env`がある公開先には使えません。生成するmanifestは固定Coreコミットの `https://codeload.github.com/Knotplane/core/tar.gz/<commit>` を参照します。

## 構成

- `src/pages/index.astro` はトップページ
- `src/documents/guide.mdx` はドキュメント本文とコード例
- `src/pages/docs/index.astro` は目次とページレイアウト
- `src/components/` は共有UI
- `src/styles/` は共有・ページ別スタイル
- `public/mark.svg` は Knotplane のマーク
- `public/_headers` はインストーラーを安全なレスポンスヘッダーで配信する設定
- `cloudflare.config.ts` は Cloudflare の Worker 名・カスタムドメイン設定

`/` と `/docs/` を静的ページとして生成します。ホスティング側でSPAフォールバックは不要です。公開先は `https://knotplane.tah5882.dev` を想定し、インストーラーの完成物は公開時に `public/install.sh` として配置します。インストーラーのソースとテストは別の `Knotplane/installer` リポジトリで管理します。

製品の実装仕様は [core の docs](https://github.com/Knotplane/core/tree/main/docs) と [SDK README](https://github.com/Knotplane/sdk/blob/main/README.md) を正とします。公開サイトに載せる内容は、実装の変更に合わせてここへ追加します。
