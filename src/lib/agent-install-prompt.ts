const choices = {
  target: {
    ask: "まだ未指定。現在の端末か、導入を許可した管理下のSSH先かを最初に確認する",
    current: "現在操作している端末（利用者が意図した端末と確認できない場合は実行前に確認する）",
    ssh: "私が管理する別ホスト。設定済みのSSH接続先名を私に確認する",
  },
  platform: {
    auto: "事前チェックで判定する",
    linux: "Linuxを想定。実際のOSを事前チェックで照合する",
    macos: "macOSを想定。実際のOSを事前チェックで照合する",
    windows: "Windows Serverを想定。実際のOSを事前チェックで照合する",
  },
  scope: {
    local: "ローカルのみ。外部公開しない",
    discuss: "未定。用途を一問で確認し、承認されるまでは外部公開しない",
    public: "公開を検討。外部公開の可否と変更内容は別途明示承認を得る",
  },
} as const;

const option = <T extends string>(values: Record<T, string>, value: string | undefined, fallback: T) =>
  value && Object.hasOwn(values, value) ? values[value as T] : values[fallback];

/** Stable selection for blank input, null for an invalid literal. */
export function selectedVersion(input: string | undefined): string | null {
  if (!input?.trim()) return "安定版";
  const tag = input.trim();
  return tag.length <= 30 && /^v(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/.test(tag) ? tag : null;
}

export function buildAgentInstallPrompt(options: { target?: string; platform?: string; scope?: string; version?: string } = {}) {
  const version = selectedVersion(options.version);
  if (version === null) throw new Error("Invalid release tag");
  return `Knotplane のサーバー本体を、私が管理していて導入を許可したホストに新規インストールしてください。

対象: ${option(choices.target, options.target, "ask")}
想定OS: ${option(choices.platform, options.platform, "auto")}
利用範囲: ${option(choices.scope, options.scope, "local")}
本体のバージョン: ${version}

1. 選択されていない事項は、進行に必要な判断だけ私に質問してください。対象が未特定のときは、接続や実行の前に確認してください。SSHなら設定済みの接続先を使い、ホスト鍵の警告は回避しないでください。秘密鍵やパスワードを要求したり、チャットに貼らせたりしないでください。
2. 対象が確定したら、公式ガイド https://knotplane.tah5882.dev/docs/start/ を開き、対象OS・CPU、空き容量・メモリ、Dockerの有無と種別・実際の接続先、必要ポート、既存のKnotplaneを読み取り専用で確認し、対応する経路を選んでください。OSやDockerの状態を利用者に聞くのは、自分では確認できず、導入経路を決めるために必要なときだけにしてください。対応外、既存インストール、ポート競合、接続先が不明なDocker、リモート・共有のDockerを検出した場合は、停止して報告してください。
3. 公式配布のインストーラーをファイルに保存し、配布元と中身を確認してください。ダウンロード結果を直接シェルやsudoに渡さず、選んだ経路の公式事前チェック（利用できる場合は --check）を実行してください。版を指定した場合、見つからないからといって安定版に切り替えないでください。
4. 対象・選んだ導入経路・実行コマンド・予定する変更を私に示し、私の明示的な承認を待ってからインストールしてください。Dockerの導入や既存のDockerエンジンへのアクセス、VM、権限昇格が必要なら、その理由も示してください。公開は別途明示承認がある場合だけです。DNSやファイアウォール、ルーターを勝手に変更しないでください。失敗時に既存ファイルやデータを上書きせず、理由を報告してください。
5. 終了後は公式手順で本体のバージョン・稼働状態・承認された範囲からの到達性を確認し、確認済みの結果と未確認の点を分けて報告してください。セットアップURLやトークンは取得・記録・転送せず、管理者登録は私が公式手順で行います。秘密情報を出さずに実行できない手順は、私の端末操作に引き継いでください。`;
}
