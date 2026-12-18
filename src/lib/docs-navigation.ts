export const docs = [
  { slug: "start", label: "導入と初期設定", description: "対応ホストを選び、Knotplaneをインストールして最初の管理者を登録する。", sections: [
    ["install", "インストール"], ["vm-hosts", "macOS・Windows"], ["quickstart", "管理者を登録"], ["agent-install", "AIエージェントに導入を頼む"],
  ] },
  { slug: "deploy", label: "アプリをデプロイ", description: "最初のWebサービスを作り、ソースを選んでデプロイとロールバックを行う。", sections: [
    ["canvas", "最初のWebサービス"], ["deploy", "ソースと変更を適用"], ["revisions", "変更とリビジョン"],
  ] },
  { slug: "connect", label: "接続・データ", description: "GitHub、環境、変数、ネットワーク、データベースをアプリにつなぐ。", sections: [
    ["github", "GitHubデプロイ"], ["environments", "EnvironmentとPreview"], ["variables", "変数とSecret"], ["network", "Networkと公開"], ["resources", "DatabaseとVolume"],
  ] },
  { slug: "developers", label: "SDK・CLI・MCP", description: "用途に合うパッケージを選び、CLI、型付きBinding、RPC、MCPを使う。", sections: [
    ["packages", "パッケージ一覧と導入"], ["cli", "CLIと設定ファイル"], ["bindings", "Bindingsと生成コード"], ["rpc", "Service Binding RPC"], ["mcp", "MCP"],
  ] },
  { slug: "platform", label: "プラットフォーム機能", description: "Group、権限、データ、自動化、Runtime、拡張サービスを調べる。", sections: [
    ["groups", "Groupと権限"], ["data", "データと自動化"], ["runtime", "Runtime"], ["extensions", "拡張サービス"],
  ] },
  { slug: "operations", label: "運用・復旧", description: "チームと承認、日々の運用、バックアップ、ホスト更新の手順を確認する。", sections: [
    ["team", "チームと承認"], ["operations", "監視と操作"], ["recovery", "バックアップと復旧"], ["host", "ホストの保守"],
  ] },
] as const;

export type DocSlug = typeof docs[number]["slug"];
export const docPath = (slug: DocSlug) => `/docs/${slug}/`;
