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

## 構成

- `src/pages/index.astro` はトップページ
- `src/documents/guide.mdx` はドキュメント本文とコード例
- `src/pages/docs/index.astro` は目次とページレイアウト
- `src/components/` は共有UI
- `src/styles/` は共有・ページ別スタイル
- `public/mark.svg` は Knotplane のマーク

`/` と `/docs/` を静的ページとして生成します。ホスティング側でSPAフォールバックは不要です。

製品の実装仕様は [core の docs](https://github.com/Knotplane/core/tree/main/docs) と [SDK README](https://github.com/Knotplane/sdk/blob/main/README.md) を正とします。公開サイトに載せる内容は、実装の変更に合わせてここへ追加します。
