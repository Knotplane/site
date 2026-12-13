# Knotplane site

Knotplane のホームページとドキュメントを置く静的サイトです。

`public/` が配信するルートです。ビルド手順や依存パッケージはありません。

## ローカルで見る

```bash
cd public
python3 -m http.server 4173 --bind 127.0.0.1
```

ブラウザで `http://localhost:4173` を開きます。

## 構成

- `public/index.html` はトップページ
- `public/site.css` はトップページのスタイル
- `public/docs/` はプロダクトドキュメント
- `public/mark.svg` は Knotplane のマーク

製品の実装仕様は [core の docs](https://github.com/Knotplane/core/tree/main/docs) と [SDK README](https://github.com/Knotplane/sdk/blob/main/README.md) を正とします。公開サイトに載せる内容は、実装の変更に合わせてここへ追加します。
