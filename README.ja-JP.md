<p align="center">
  <img src="src/assets/logo.png" width="96" height="96" alt="Verse Claw logo" />
</p>

Review Center の折りたたまれた Change Context は明示的に有効化し、4 種類の比較、ダイジェスト固定コメント、審査判断を表示します。変更適用は既存の承認・Git・Coding journal を使用し、審査承認でタスク完了やマージは行いません。[詳細](docs/modules/workspace-and-coding.md)。 Windows のソースホストでの検証範囲と機能ゲートのロールバックは[段階的有効化](docs/dev/change-context-review-loop/rollout.md)を参照してください。

`runtime.providerBudget` でホスト、プロジェクト、セッションの予算を明示的に設定できます。子の呼び出しはセッション owner の workspace を継承し、予約額と不明な費用は runtime owner が保持します。[リソースと観測](docs/modules/resources-and-observability.md)で対象範囲と精算の制約を確認してください。

# Verse Claw

タスクレポートで呼び出しごとの出典選択、作業ビュー改訂、文字予算、実際の使用量と要求ダイジェストを確認できます。転送記録がない場合は不明と表示します。[詳細](docs/modules/context-and-memory.md)。

共有資料は送信前に元の所有者で再確認します。主張の適用条件、競合・置換の参照を保持し、撤回済みや係争中の本文は状態と出典参照に置き換えます。

Chat は完全な会話 ID をタイトル付きの参照として表示します。サイドバーから会話を入力欄へドラッグして参照できます。送信後は省略表示されたクリック可能な `@会話名` が表示され、クリックすると会話を開いて元の下書きに戻れます。アーカイブ済みの会話では履歴の閲覧とアーカイブ解除ができ、削除済みの参照には「会話が見つかりません」と表示されます。参照を送信すると、現在のモデルが許可された最近のメッセージを読み込み、実際の件数と省略状態を表示します。

会話本文では、裸の URL を控えめなドメインカプセルで表示し、独立した URL ではホストとパスを表示します。URL だけのリストはソースカードになり、異なる外部 URL が 3 件以上ある返信には折りたたみ可能なソース一覧が付きます。会話内の URL に 500 ミリ秒間ホバーするかキーボードでフォーカスすると、利用可能なページ情報と操作を含む 300 px のプレビューが開きます。入力欄の 208 px の画像プレビューはそのままです。

ランタイムの連携では、タスク owner の行動・時間・費用予算に基づいてコンテキスト整備を計画できます。モデル全体のウィンドウと追加注入の文字数は別々に計上します。キャッシュ命中率には入力・キャッシュ読み取り・書き込みの使用量が必要です。現在の作業ビューの再読込は宣言済みの出典pinとリビジョンを確認し、読込後の権限取消で本文を拒否しても読込済みバイトを計上します。証拠の再読込は元のTaskレシートでバイト数を予約し、未確定の読込と重複要求を管理します。APIは[コンテキストとメモリ](docs/modules/context-and-memory.md)を参照してください。

**設定 → 一般**でライト・ダーク・システム連動を切り替え、プリセットまたは任意のアクセントカラーを選べます。会話の文字サイズは 12〜22 px、書体はシステム・明朝体・等幅から選択できます。変更はプレビューにすぐ反映され、この端末に保存されます。設定画面の文字サイズは会話とは別に変更できます。選んだ色は設定ページ、メニュー、ダイアログにも反映されます。

プロジェクトを有効にすると、選択済みのモデルを保持しながら、ディレクトリと権限ポリシーをランタイムに同期します。

結果が未確定の操作がないタスクは、リース期限後も同じセッション世代とワークツリーで継続できます。所有権の epoch を進めて古い資格情報を無効化し、結果が不明な副作用は引き続き照合を要求します。

Gateway の再起動後、復旧タスクはデスクトップの接続認証を待ってから副作用の実行権を取得します。

再起動時の復旧は、各 agent の `global` セッションと失敗通知をその所有 agent に送ります。authority モードでは、サブエージェントの自動継続全体で復旧を最大 2 回に制限し、待機や圧縮を挟んでも回数を引き継ぎます。新しいセッション世代では回数をリセットします。

Agent の起動時は、設定とワークスペースが一致する Gateway のプラグイン状態を再利用します。変更後は対応するスコープで読み込みます。

Gateway の設定監視は、実際の再読み込み時に定期タスク、MCP の終了処理、プロバイダー更新の実行モジュールを読み込みます。起動時の配信キューが空の場合、送信と応答の実行モジュールを読み込みません。
接続時のスナップショットは、ヘルスチェックや更新処理を読み込まず、キャッシュ済みのヘルス情報と更新通知を参照します。機密情報を含むヘルス結果は公開キャッシュと分離します。
準備状態の確認は接続チャレンジの受信だけで行い、認証と RPC の実行モジュールは最初のリクエストフレームを受信した時点で読み込みます。

ネイティブパーサーは、対応する言語のコードを初めて解析するときに読み込みます。

Agent のコンテキストとライフサイクルの実行モジュールは実行開始時に読み込まれ、ハーネスの選択には既存のメタデータを使います。
軌跡データの読み取り時にセッション情報を準備し、接続が閉じたら購読を解除します。

プロジェクトメニューから Git の初期化、作業ツリーの作成と切り替えを行い、各会話と下書きを引き継げます。

会話ツールは範囲を限定した検索と読み取り専用の詳細表示に対応し、他の会話のタスク目標、実行参照、観測済みの操作、情報源の状態を確認できます。タスクの書き込み権限を持つセッションは、証拠付きの知見や成果物の参照をバージョン付きで共有できます。現在のワークスペースで共有資料を検索し、バージョンの変更やモデルへのリクエストで使われた資料を確認できます。競合履歴の読み取りは範囲内に制限され、未完了の場合は不明状態を保ちます。[会話](docs/modules/sessions.md)を参照してください。

連携の詳細では、セッション世代、タスクツリー、元の実行ごとのモデル使用量を確認できます。リソースの所有元、タスクの段階、ホスト・プロジェクト・セッションごとの予算も表示します。[会話のアクティビティ](docs/modules/sessions.md)。

会話操作は下書きを保持し、管理サービスが確認した結果を表示します。アーカイブ設定から中断したアーカイブ・復元・削除を続行できます。コンテキスト変更はセッション世代を確認し、ストレージはタスクや会話が管理する作業ツリーを保護します。チェックポイントの復元は現在のセッション世代を送信し、その会話に記録された作業ディレクトリを使います。 チャットの再読み込み後は、Gateway から現在の接続準備状態とセッション操作を読み取ります。

Chat は同じ会話とタスクを、設定済みの別のチェックアウトへ移行できます。目標と成果物の参照を保持し、元の処理の完了と移行先の所有権を確認します。中断した移行は保存済みの操作から再開できます。
通常のストリーミングテキストはフレームごとにまとめて更新します。承認、キャンセル、エラー、完了は即時に反映し、返信の生成中も完了済みメッセージを安定して表示します。

長い会話はメッセージの実測高さで表示範囲を選び、DOM 上限内で読み込み済みの古い発言へ移動できます。履歴・プレビュー・投影のキャッシュは 32 MiB の共通予算を使い、削除されたキャッシュ内容は既存の履歴・メディア経路から再読込します。

互換性のあるファイル購読はネイティブ監視を共有し、フィルターと解除ハンドルは個別に保持します。知識ソースのディレクトリ再作成後は監視を再開し、複数ウィンドウは Main の新しい Git 状態を共有します。

管理対象プロセスは終了結果を確認するまで共有 executor の参照を保持します。poll は標準入力とキャンセルの処理枠を残し、出力は合計バイト上限と既存 artifact 参照で扱います。

ターミナルPTYと管理対象プロセスは宣言済みホスト容量を共有します。既知のサーバーポートを起動前に予約し、古い世代からの操作を拒否します。終了結果が不明な場合は予約を保持して復旧時に照合します。[端末リソースの所有権](harness/specs/guides/terminal-resource-ownership.md)。

リソース負荷が高い場合は新しい実行を制限し、実行中の処理は完了まで枠を保持します。Agent の待機キューには上限があり、キャンセルは速やかに反映されます。効率サンプリングを無効にすると診断記録は停止しますが、リソース保護とアイドルプロセスの回収は続行します。[リソースと観測](docs/modules/resources-and-observability.md)。

リソースのポップオーバーを開くと、現在の会話のコーディネーター状態と worker の実行結果を再取得します。

会話から Git リポジトリを作成し、独立した worktree を選択して下書きを復元できます。`/storage` と **設定 → ストレージ** は、会話ファイル、プロセスメモリ、worktree の使用量を表示する同じページを開きます。[操作と所有権](docs/dev/session-worktree-storage.md)。

チャットのヘッダーと会話のホバー詳細に、その会話に紐づくブランチを表示します。ストレージでは、各 worktree に紐づくワークスペースと会話を確認でき、実行中の会話を強調表示してそのまま開いたり、その worktree で新しい会話を直接開始したりできます。任意のクリーンアップ期間は初期状態でオフです。7、14、30、60 日を選ぶと、条件を満たした worktree が確認対象として表示され、削除にはホストの承認が必要です。

Git レビューで作成した PR は現在の会話に記録されます。会話環境は draft、open、closed、merged の状態を更新し、サイドバーは最後に確認した PR を表示します。ストレージから関連会話を直接開けます。GitHub パネルにはオープン中の Issue が読み取り専用で表示され、各リポジトリページへ移動できます。

Runtime が管理する worktree の所有権、作成段階、マージ意図は SQLite に保存され、再起動後も復元できます。パスの置換、作成未完了、マージ結果不明の場合はリソースを保持し、古い実行資格の使用を拒否します。[登録と復元の契約](harness/specs/guides/execution-domain-registry.md)。

管理対象ツールは実行前にタスクの取得権、セッション世代、永続 checkout writer を共同確認し、既存のマージ・固定・クリーンアップ owner と資源を共有します。writer は呼び出し間も保持され、不明な結果やバックグラウンドプロセスは元の owner が照合します。[書き込み契約](harness/specs/guides/checkout-writer-ownership.md)に移譲・復旧・外部書き込みの境界を記載しています。

チャットメニューはライト／ダーク両テーマで不透明なグレーの面を使い、モデルのブランドアイコンと完全なモデル名、会話状態のリンクされたワークツリーを表示します。

会話を開くと所属ワークスペースへ切り替え、下書きを復元します。ブランチ操作は表示中の作業場所を更新します。派生会話は元の会話から展開でき、検索可能なメニューでは重複しません。[会話ナビゲーション](docs/dev/chat-worktree-session-navigation.md)。

セッションのライフサイクル表示は、元の v2 軌跡イベントから共通アセンブラーで構成します。Verifier の完了報告は、設定に従って修正タスクを lead に渡し、修正後に独立した再検証を行います。

Skill 設定はランタイム設定に保存され、管理対象のスキルは詳細からアンインストールできます。Agent Dev は通常のチャットとツールイベントを収集し、トークン使用量の重複を除きます。

会話の切り替えで読んでいたメッセージ位置と下書きを復元します。バックグラウンド処理の状態が変わっても、ポインターやキーボードで操作中の行は移動しません。未設定の担当者、権限エラー、依存待ちには理由と次の操作を表示し、派発時の計画と現在のキューを区別します。

メッセージの分岐には記録済みの会話境界を使い、利用できない場合は理由を表示します。別の会話へ続ける際は既存の編集可能な引き継ぎプレビューを開き、明示的な作成操作で実行します。

**設定 → 一般**（および**セッションと復旧**）の「実行中の送信方法」では、実行中に送信したメッセージを現在の実行への非中断ガイドとして即時送信する（既定：**即時ガイド**）か、完了までキューに待機させる（**キュー待機**）かを選択でき、OpenClaw の `messages.queue.mode` に同期されます。分岐は次の質問用に新しい会話を開き、要約での引き継ぎは内容を確認してから「作成して送信」します。文脈の統計と参照元は必要に応じて展開できます。[会話操作](docs/dev/chat-continuity-controls.md)。 指定した実行へのガイドの応答が失われた場合、実行終了後も入力欄から元の受領記録を確認できます。確認後は送信時から変更していない下書きだけを消し、その後の編集は保持します。

セッションの識別情報が読み込まれると引き継ぎを準備できます。サイドバーからの引き継ぎは読み込みを待ち、プレビューは現在のセッション世代に対応します。
有効化が中断された場合も、再試行では元の子セッションを再利用し、送信前に世代を確認します。

**チャット、コード、知識、Agent 実行を 1 つのデスクトップ作業空間に。**

[English](README.md) · [简体中文](README.zh-CN.md) · [日本語](README.ja-JP.md) · [Русский](README.ru-RU.md)

[モジュール詳細（中国語）](docs/modules/README.md) · [はじめに](#getting-started) · [アーキテクチャ](#architecture) · [開発](#development) · [トラブルシューティング](#troubleshooting) · [ドキュメント](#documentation)

Verse Claw は、組み込み OpenClaw Runtime 上に構築された Electron デスクトップアプリです。会話、プロジェクト workspace、コーディングツール、知識レビュー、メモリ、マルチ Agent 編成、メッセージチャネル、スケジュール、runtime 診断を 1 つのローカルデスクトップ製品にまとめます。

このリポジトリは renderer の薄いラッパーではありません。React UI、Electron Main Host、型付きプロセス間 contract、vendored OpenClaw Runtime、VerseBrowser、VerseShell 実行基盤、VToken の退役記録、実行可能な Harness 仕様、build/evidence/release pipeline を含みます。

> **現在の状態：**`0.4.9-alpha.0`、controlled preview。Windows x64 のローカル workflow が主な検証対象です。macOS/Linux には build target がありますが、platform runtime の検証は別です。component graduation や agent-driven evidence は、release、GA、liveReady、productApproved を意味しません。


会話の読み取りは応答前に権限を再確認し、途中でアクセスが取り消された場合は取得済みの詳細を返しません。


ソースセット編成はメンバーの追加・除外・並び替えプレビューと保存レシートを提供し、版番号・内容ダイジェスト・べき等キーを保持します。同一 `idempotencyKey` の再試行は単一セットを返し、異なる内容や古い `expectedRevision` による同時更新は差分付きで競合を返し、参照除外後も元のソースは変更されません。

べき等キー付きの更新には元の版番号が必要です。再試行のレシートと競合の詳細は、過去に除外された参照も含め、現在の owner の読み取り権限で検証されます。

## 製品を構成するモジュール

| 領域 | 現在の形 | 詳細 |
|---|---|---|
| LLM / モデル | account ベースの provider 設定、OAuth/API key/local auth、protocol adapter、fallback、turn/session model override、streaming、tool loop、ドラッグ中に文字で確認できる reasoning effort、usage、推定 cost | [LLM とモデル（中国語）](docs/modules/llm-and-models.md) |
| 会話 / session | JSONL append-only session tree、run、abort/stop/archive/delete、checkpoint、compaction、handoff/fork、sidebar、group、long-session coordinator | [Session（中国語）](docs/modules/sessions.md) |
| Context / memory | Context Orchestrator、管理対象の注入に6,000文字の上限と編成後の追加内容の別集計、Workspace Context、health score、輪郭だけの円形表示と記録されたソースの詳細、設定での表示切替を備えたチャット TokenTag、独立 Role/Runtime store 上の単一 Memory surface | [Context と Memory（中国語）](docs/modules/context-and-memory.md) |
| Workspace / coding | preflight、4 種類の permission mode、file preview、PTY terminal、web preview、Git、review、write journal、stale-write guard、auto verify | [Workspace と coding（中国語）](docs/modules/workspace-and-coding.md) |
| Knowledge | Markdown/wiki-first Library、Inbox → Draft → Steward → Proposal → explicit apply、Source Set、OKF、Runtime Lessons/SEKB、provenance、governance | [Knowledge（中国語）](docs/modules/knowledge-base.md) |
| Multi-agent / tasks | Agent/Persona/Role、9 組み込み role、routing、team template、resource-aware wave、subagent admission、Task Ledger、Task Loop、ClawGraph | [Multi-agent と task（中国語）](docs/modules/multi-agent-and-tasks.md) |
| タスク追跡レポート | 永続タスクのカードを展開すると、ソース、実行、操作結果、候補の検証、保存済み証拠を確認できます。調整役と実行役のモデル呼び出しは元の記録で重複排除され、カタログ価格は推定値、取得できない費用は不明として表示されます。 | [タスク追跡レポート](docs/modules/multi-agent-and-tasks.md) |
| プロジェクトとセッション | プロジェクト名から担当セッションを開き、異なる agent の明示的に関連付けられた担当者も表示します。既存グループ内で派生セッションとタスクを確認できます。タスク履歴から関連セッションとチェックポイントの成果物を開けます。分岐の質問は下書きになり、引き継ぎは作成後に送信され、再起動後も照合・復旧できます。 | [セッションとタスク（中国語）](docs/modules/multi-agent-and-tasks.md) |
| Verse components | VerseGit repository/evidence control plane、VerseShell governed execution、VerseBrowser driver、退役 VToken | [Verse tools（中国語）](docs/modules/verse-tools.md) |
| Resources / observability | ResourceFabric の操作別レイテンシ基準とメモリ/event-loop 圧力制御、バックグラウンド降載、プロセス追跡、token/cost 上限と回復。Observability ではモデル呼び出し、ツール、エラーを時系列で確認できます。 | [Resources と observability（中国語）](docs/modules/resources-and-observability.md) |
| Integrations | 15 channel types、Scheduled、Skills/MCP、Inbox、Remote Task、Code Review、VerseConf、media、Billing、Agent Dev | [Integrations（中国語）](docs/modules/integrations-and-surfaces.md) |

ナレッジの「ソース」で、テキスト添付、収集項目、エクスポートした項目表を1件ずつプレビューし、受信箱の候補または下書きとして保存できます。保存結果から項目を開けます。既存の下書きの改訂時はバージョンと編集権限を確認します。

ガバナンスの健全性監査では、現在のワークスペースまたはアクセスが許可されたソースセットを選べます。保存済みレポートの読み取りと新しい監査の実行は別操作です。レポートには各チェックの状態、対象範囲、根拠、版、判定基準が表示されます。重複候補、適用条件の違い、古い情報、リンク切れ、出典不足、競合は確認用の結果として表示します。インデックスの状態は検索可用性のみを示します。草稿または提案への受け渡しは、項目ごとの操作を選んだ場合に行います。

詳細 module document は現在 Simplified Chinese で保守されています。source path、API 名、evidence link は言語非依存です。4 つの root README が多言語入口です。

会話本文と入力欄は利用可能な列幅を共有します。進捗説明の後に続くツール操作をグループ化し、初期状態で折りたたみます。折りたたみ時は背景のない操作アイコンと最新の処理を表示し、文字が左から右へ一度現れ、実行中は白い shimmer が続きます。現在実行中の折りたたみ要約だけが Lucide アイコンのアニメーションを再生します。展開時と終了後は静止し、ホバーでは再生しません。動きを減らす設定では文字とアイコンを静止表示します。展開したツールとコマンドは背景、進捗フィル、経過時間と完了マークを備えた呼び出しバーで表示します。アイコンはファイル形式、Git、ブラウザー操作、テスト、ビルド、パッケージ、記憶、データベース、エージェントに対応します。展開すると呼び出し、引数、結果、コマンド出力、ファイル変更を順に確認できます。完了後は静止表示となり、手動の開閉状態を保持します。進捗、最終回答、成果物、応答待ちの要求は引き続き利用できます。長いプレビューは折り返し、コピーには保持された全文を含めます。完了した返信の操作、時刻、トークン使用量も本文に揃えます。

左側のターンプレビューから会話をブックマークし、ブックマークボタンで保存したターンへ移動できます。ツール詳細は滑らかに展開し、要約は本文より小さい文字で表示します。ワークスペース操作と設定ナビゲーションは共通のツールチップを使用します。

実行中の要約には、思考中、ツール結果の処理中、返信の作成中といった状態が表示されます。並列呼び出しの一つが失敗すると、失敗した対象と進行中の操作を個別に確認できます。

タッチ操作では入力欄の主要ボタンに 44 px 以上のタップ領域を確保します。失敗した計画更新は実行詳細に残り、現在の計画を置き換えません。

会話状態は表示レイヤーに応じて質感を分けます。同一レイヤーの自動展開では会話用紙に溶け込む低コントラストの単一シート（段差キャップや影、内部の色面ポケットを省いた細線区切り）で本文の視線を妨げず、閉じた後のオーバーレイ再表示では入力欄と揃えた三層のマット紙階層を維持します。サブエージェントの状態は左側の会話リストと同じステータス表示を共有し、完了したプロセスは履歴に折りたたみます。プロセスの出力は会話と同じターミナル表示を使い、全文コピーと閲覧位置を維持するスクロールに対応します。ツール呼び出しと結果を一つにまとめ、診断情報は末尾に置きます。

セッション環境は会話開始後に実際の変更や活動が発生すると 2 つの展開状態を使い分けます。広い画面で右ワークスペースが閉じている場合は同一レイヤーで自動展開し（会話と入力欄全体を左に逃がして重なりを防ぎ、いつでも閉じられます）、閉じた後に再度クリックした場合は会話幅を変えずに上層オーバーレイとして開きます。収納中はツールバーの二層ピルで概要を示し、競合やブロック、高いコンテキスト負荷には三層マットの診断カードを表示します。ワークスペースを閉じてもタブと選択内容は保持されます。現在の worktree ブランチで最後に確認した PR は draft、open、closed、merged の状態とともに表示され、直接開けます。

空のチャットでは入力欄の下にプロジェクト選択を表示し、そのメニューからローカルの作業コピーやワークツリーを選べます。読み込み済みの空のチャットでは、Gateway が切断されてもこれらのローカル操作を利用できます。開始アクションはクイックスタートから開きます。ファイルに変更があると入力欄の上にコンパクトな変更バーが現れ、ブランチと重複を除いたファイル数を表示します。「変更を確認」からレビューを開き、ブランチ検索・切り替えとワークツリー操作はメニューから利用できます。

入力中に参照と Markdown 構文が強調されます。「参照」を展開すると、リポジトリ、セッション、ファイルを開いたり、色や寸法をコピーしたりできます。「プレビュー」で Markdown、LaTeX、JSON、Git diff、長い下書きを入力欄に表示し、「ソース編集」で原文に戻れます。認識されたキーは画面とコピー・切り取りで伏字になり、送信時には原文を使います。

リポジトリ名や URL だけを貼り付けると、入力欄に参照が表示されます。ウェブリンクにはサイトのアイコンが付きます。マウスを重ねるかキーボードでフォーカスして半秒待つと、利用可能な 16:9 のプレビューが表示されます。「リンクを編集」で元のテキストに戻り、手入力したリンクも「参照を表示」で切り替えられます。文中のリンクは「参照」から確認できます。認識できる会話 ID やキーだけを貼り付けると、会話を開けるタイトルが一行で表示されます。鉛筆ボタンで元の識別子を編集できます。

入力欄のモデル、ナレッジ、権限メニューは、追加メニューと同じコンパクトなサーフェスとぼかしの展開アニメーションを使用します。ウィンドウ内に収まり、別のメニューを開くと閉じます。Escape と動きを減らす設定にも対応します。

入力欄のモデルボタンは、現在のモデルと Preview Slider を持つコンパクトな推論カードを開きます。モデル行を押すと、検索とプロバイダー別の Rare UI 一覧が展開され、推論コントロールを隠します。スライダーの浮動プレビューは推論の強度を文字で表示します。新しい会話は直近の利用可能なモデルを引き継ぎ、既存の会話は各自の選択を保持します。変更は次のメッセージから適用され、Agent の既定モデルは設定で管理します。

ランタイムの承認要求は該当会話の入力欄を置き換え、コマンド、作業ディレクトリと選択肢を表示します。ページの他の部分は操作でき、承認処理が終わると元の入力欄、下書きと添付ファイルが復元されます。

質問、選択肢、計画確認と権限要求は、入力欄の位置に同じ確認パネルを表示します。ランタイム承認を最優先し、次にワークスペース権限、その他の要求を一件ずつ表示します。元の下書きと中断した質問の選択は保持され、要求の処理後に復元されます。材質、角丸と操作行は入力欄と統一されています。実行後の計画は処理詳細に残ります。アクティビティパネルはサイドバーと同じ会話行を使います。

会話には、どのツールが生成したかにかかわらず、そのターンの成果物が表示されます。音声と動画はネイティブコントロールでその場で再生でき、ファイルの欠落、サイズ超過、再生不能の場合は明示されます。画像は取得元を問わず同じビューアーで表示します。リモートの画像とメディアは開く操作から確認できます。グラフは宣言された種類で描画され、データ表も確認できます。その他の構造化リソースはラベル付きの代替カードで表示されます。

送信したメッセージと返信の両方で、Markdown の表、タスクリスト、コードブロックを表示できます。GitHub リポジトリはアイコンと `owner/repo` を小さくまとめて表示します。文中の `owner/repo#42` と `owner/repo@abcdef1` は Issue やコミットを開きます。認識されたセッション ID やキーを選ぶと、その会話を開けます。長文はプレビューから全文を展開できます。コピーすると全文の Markdown が入り、認識した API キーは伏せ字になります。送信時と元のメッセージの編集時には元の値を使用します。

入力中に Markdown、リンク、既知のセッション ID、JSON、Git の差分を下書き内でプレビューできます。送信前にセッションリンクを開くこともできます。長い下書きではプレビューを折りたたみます。認識したキーは編集中とコピー・切り取り時に伏せ字になり、送信には元の値を使用します。

下書きのカードには、入力中の文章から見つかった参照がまとまります。たとえば `repo:facebook/react`、`src/App.tsx:42`、`npm:zod`、`#0EA5E9`、`1280×720` は、リポジトリ、ファイル、パッケージ、色見本、縦横比として表示されます。折りたたむと概要と件数が残ります。参照を選ぶと開き、色やサイズを選ぶとコピーできます。

`@` を入力すると、ナレッジソース、ローカルの Agent、Task Ledger ノード、MCP サーバー、スケジュール済みタスク、チャンネル、ワークスペースパネル、アプリページを候補から選べます。選択すると `@set:release`、`#TF-0989`、`@route:task-ledger` のようなトークンが入力欄に挿入されます。表示された参照を選ぶと対応する画面が開き、トークンはモデルへ送るプロンプトにも残ります。

## 現在の成熟度境界

| Label | 意味 |
|---|---|
| `default` / `advanced` | 宣言された controlled-preview 範囲内の製品 surface。GA ではありません。 |
| `internal` | 実装または内部 API はあるが、独立した user product entry はありません。 |
| `shadow` / `experiment` | 観測または限定的 experiment。routing、write、approval authority は持ちません。 |
| `retired` | compatibility、provenance、rollback inspection のためだけに保持。 |
| `agent-driven` | agent が生成し、そのように表示した evidence。real-human evidence ではありません。 |

現在の machine-readable component catalog は 54 行です：13 default、12 advanced、23 internal、6 retired、0 experiment。分類は runtime proof ではありません。詳細は [component disposition matrix](docs/dev/component-disposition-matrix-20261021.md)。

重要な default：

- Workspace Context と read-only DCS context tools は宣言された health / permission gate 下で有効です。
- Runtime Memory injection、SEKB automatic writeback、Browser private network は default-on ではありません。
- SEKB は原則のバージョンと実行に紐づく明示的な採用を記録し、実行結果と独立したタスク評価を分けて保存します。明示的な作業ビューの試行では、解決済みの経験参照をチェックポイントと試行ごとに実際の HTTP リクエストおよびそこから生じたツール操作に紐づけます。メモリのフィードバックは診断に使用し、検索順位や保持判断には影響しません。[RSI の証拠と境界](docs/dev/rsi-capability-and-boundaries.md) を参照してください。
- 制御された RSI prompt 研究では親バージョン、学習証拠の帰属、固定した検証の判断を記録します。候補は独立して封印した評価計画に紐づけます。
- 明示的な経験カタログ実験では、経験なし、適格な全件、条件付き、同規模のランダム抽出を比較できます。提供、最終保持、実際の送信を別々に記録します。[リクエスト収集の契約](harness/specs/tasks/autonomy-context-c09.md)を参照してください。
- 任意の手順的経験は、検証済みの選択機会に基づいて有効なカタログから外れ、条件の再出現時に復帰できます。原本と固定・重要な項目を保持し、既存のownerで復帰後の採用と読込コストを記録します。
- [経験学習](harness/specs/tasks/autonomy-context-c10.md)は元の試行、反例、バージョン履歴と分離した転移ライブラリを保持します。[対応実験](harness/specs/tasks/autonomy-context-c13.md)は介入を固定し、owner記録からタスク結果、全呼び出しコストと実行時間を再計算します。
- 実モデル実験の `--comparison main` は同じチェックポイントから4群を実行し、各群を最大4リクエストに制限します。既定の `relevance` はカタログの2群比較を維持し、保存したリクエストと成果物をオフラインで再検証できます。
- VToken は retired。旧 env/config では production assembly / sidecar を再有効化できません。
- VerseGit と VerseShell は既定で無効です。ホスト統合は以下の責務と権限の境界を維持します。
- Dreams は retired。Image Generation は developer/test gate で、通常の製品 navigation ではありません。
- `liveReady=false`、`productApproved=false`、`defaultOn=false` は product lock として維持されます。

<!-- VERSE-TOOLS-BOUNDARY-START -->
**VerseGit の境界付きコーディングループ：**既定で無効、一般提供は未承認です。win32-x64 M1 provider はリポジトリの事実を提供し、候補の検証は VerseShell で実行します。write journal と Git apply はホストが管理します。M4 landing/admission は未承認で、`liveReady=false` と `productApproved=false` を維持します。VerseShell も既定で無効です。VerseBrowser は利用可能かつ所有セッションに紐づく runtime action のみ受け付け、モデルの引数でホストの承認を代替できません。リクエスト単位の private-network 検査はリダイレクトとサブリソースも対象です。[Verse の境界](docs/modules/verse-tools.md)を参照してください。
<!-- VERSE-TOOLS-BOUNDARY-END -->

Default や release claim を変更する前に、[default configuration](docs/dev/default-config-matrix.md)、[product semantics](docs/clawx-product-semantics.md)、[capability claims](shared/capability-claims.ts) を確認してください。

## アプリ画面

画像は 2026-10-05 の Windows Electron source build で取得されました。現在の header は後続の B2 identity を使用します。Knowledge 画像では `memory-wiki` を明示的に有効化し、model account / model request は使用していません。

| **Chat / task entry**<br>[![Chat and task entry](resources/readme/2026-10-05/en/chat.png)](resources/readme/2026-10-05/en/chat.png) | **Knowledge library / review**<br>[![Knowledge library and review](resources/readme/2026-10-05/en/knowledge.png)](resources/readme/2026-10-05/en/knowledge.png) |
| --- | --- |
| **Task Ledger**<br>[![Task Ledger](resources/readme/2026-10-05/en/tasks.png)](resources/readme/2026-10-05/en/tasks.png) | **Models / provider settings**<br>[![Models and provider settings](resources/readme/2026-10-05/en/settings.png)](resources/readme/2026-10-05/en/settings.png) |

Capture condition と hash は [visual provenance](resources/readme/2026-10-05/README.md) を参照してください。

<a id="getting-started"></a>

## はじめに

前提：

- **Node.js 24.16.0 以降（24.x）**と Git。古い Windows Node 24 では TCP crash が発生する可能性があります。
- `package.json` で固定された **pnpm 11.2.2**。
- dependency、Electron、uv、agent-browser の download network access。
- Online provider account または互換 local model service。

Repository root で実行：

```sh
git clone https://github.com/Baixu22/VerseClaw.git
cd VerseClaw
corepack enable
corepack prepare pnpm@11.2.2 --activate
pnpm run init
pnpm --dir openclaw_runtime install --frozen-lockfile --ignore-scripts
node node_modules/electron/install.js
pnpm dev
```

`pnpm dev` は VerseBrowser、embedded runtime、bundled skills を build してから Vite と Electron を起動します。Gateway の ready には通常 10–30 秒必要です。Vite page だけでは完全な Electron Host services は得られません。

Gateway の起動時に読み込まれた設定更新は、起動成功時に処理済みになります。その後の設定変更と明示的な再起動要求は、進行中の起動または再起動が完了してから実行されます。明示的な停止は、クールダウン待機や起動失敗時の復旧を含む未完了の再起動を取り消します。

ソースからの起動では、通常ウィンドウとテストウィンドウの両方で共通の Runtime 起動処理によりセッションサービスを初期化します。

ビルド済み Gateway は解決済みの JavaScript Doctor 契約をネイティブで読み込み、SDK エイリアスの準備を減らします。Windows のプラグインファイル URL は、ネイティブ読み込みとキャッシュ無効化に使うファイルシステムパスへ変換します。マウントしたソースと外部プラグインはそれぞれの契約を使い、移行チェックも継続します。バンドルチャンネルの一覧と ID 検索はルートごとに同じメタデータを共有し、チャンネル別名とリクエストごとの無効化判定もそのデータを使います。`pnpm run build:runtime` の後に `node scripts/measure-gateway-startup.mjs` を実行すると、隔離したループバック環境と空のキャッシュで比較できます。有効な各サンプルは対象ローダーの呼び出しと認証済み RPC の完了を確認します。

Gateway は実行時エントリー、静的モデルカタログ、モデル別名の検索とプラグインの有効化判定で現在のプラグインメタデータを再利用します。Telegram と Matrix は該当する旧ファイルがある場合にデータ読み取りモジュールを読み込みます。Reach Readers は最初のツール実行時にブラウザと文字起こしサービスを初期化します。デスクトップビルドは renderer、内蔵ブラウザのパッチとコンパイル、Electron のビルドを並行して進め、すべての成果物が完成してから終了し、ソースと成果物の対応記録を保持します。

Gateway の再接続では、同じデバイス、接続先、共有認証情報に対して認証済みデバイストークンを再利用します。トークンが一致しない場合は、同じ接続試行中に共有認証情報で一度だけ再認証します。ペアリング済みデバイスは承認済みの記録で認証し、保留中のペアリング要求の読み取りには依存しません。管理対象プロセスは Node のバイトコードを一時ディレクトリに保存し、起動完了時に書き出してクラッシュ後の再起動で再利用します。明示的な `NODE_COMPILE_CACHE` と `NODE_DISABLE_COMPILE_CACHE` の設定が優先されます。

最初の session：

1. Setup を完了する。
2. Provider/model を設定し、接続を検証する。
3. Project directory、permission mode、workspace を選択する。
4. Scoped task を送り、Workspace Panel を確認する。
5. Inbox で approval を処理する。
6. Knowledge / Memory の永続変更は review surface 経由で行う。
7. 会話は行から管理します。ホバーで「ピン留め」と「⋯」（名前変更、ワークストリームへ移動、未読にする、分岐、引き継ぎ、コピー、元に戻せるアーカイブ、削除）が表示され、右クリックでも同じメニューが開きます。長いタイトルはホバー中にスクロール表示されます。
   派生会話は浅いインデントとガイドで示し、展開時も折りたたみ時も件数を表示します。コンパクトなヘッダーの会話名から検索・切り替え・元の会話への移動ができ、チェックポイント・分岐・引き継ぎ・更新・復旧・移行・メモリ診断は「その他」にまとまります。新しい会話を作る前に現在の下書きを保存し、作成が拒否された場合は元の会話と下書きを保持します。ダークモードはサイドバー、本文、入力欄を異なるグレーで区別します。空のタスク範囲もヘッダーから開けます。Settings → Session & Recovery で静かな表示を設定できます。
8. 会話の実行中や対応待ちには、サイドバーのベルにも会話行と同じ実行アニメーションを表示します。完了やエラーなどの終了状態には共通の静的な意味アイコンを使います。実行中の会話がない場合、ベルは最新の未読結果を示し、既読後はベルに戻ります。バッジは未読数を示します。パネルには実行中の会話と経過時間、完了・エラー・承認待ちのイベントが並びます。通知はベルメニューまたは Settings → Session & Recovery で切り替えられます。サイドバーを折りたたんでも Settings は下部に固定されます。

Release に存在する package だけが download target です。Build target の存在は current version の package を保証しません。

| Platform | Configured artifact | Validation scope |
|---|---|---|
| Windows x64 | NSIS | 主な controlled local acceptance target |
| macOS x64 / arm64 | DMG、ZIP | Build target。capability ごとの platform validation が必要 |
| Linux x64 / arm64 | AppImage、DEB、x64 RPM | Build target。GUI runtime が必要 |

<a id="architecture"></a>

## アーキテクチャ

通常の request path：

```text
React renderer
  -> typed host facade (src/lib/host-api.ts)
  -> preload IPC
  -> Electron Main（authorization + dispatch）
  -> Host service および/または Main-owned Gateway WebSocket RPC
  -> embedded OpenClaw runtime
```

Runtime event は Main と `host-events.ts` を通って renderer store に戻ります。File、terminal、Git などの local service は Gateway を通らず Main で完了できます。

これは universal な `WS -> HTTP -> IPC fallback` ではありません。Renderer page は Gateway に直接接続せず、Host API を迂回する Electron IPC も追加しません。`shared/host-api/contract.ts` が typed shared boundary です。

```mermaid
flowchart LR
  UI["React renderer"] --> HOST["Typed host facade"]
  HOST --> IPC["Preload IPC"]
  IPC --> MAIN["Electron Main"]
  MAIN --> SERVICES["Desktop host services"]
  MAIN --> GW["Gateway WebSocket RPC"]
  GW --> RUNTIME["Embedded OpenClaw runtime"]
  RUNTIME --> EVENTS["Runtime events"]
  EVENTS --> MAIN --> UI
```

Main layers：

- `src/`：renderer、page、component、Zustand store、Host facade、i18n、style。
- `electron/`：Main service、IPC security、Gateway supervision、preload、desktop utility。
- `shared/`：Host API/event、domain type、4 言語 resource、authority/default manifest。
- `openclaw_runtime/`：vendored runtime、Gateway、agent、tool、channel、package、extension。
- `packages/` / `resources/`：VerseBrowser、VerseShell、skill、plugin、native asset。TF-0496 に基づき、VToken の旧 Python sidecar は製品ソースと配布リソースから削除されました。
- `harness/`、`tests/`、`scripts/`：executable rule、test、automation、evidence tooling。

詳細：[architecture guide](docs/architecture-overview.md)、[repository layout](docs/dev/repository-layout.md)。

## ローカルデータとプライバシー

別個の database server は不要です。

- Desktop setting / export は Electron `userData`。
- Runtime config は通常 `~/.openclaw`。`OPENCLAW_CONFIG_DIR` をサポート。
- Session は JSONL transcript、runtime state は SQLite も使用。
- Token history は structured session usage record から集計。Cost は推定値。
- モデル使用量の日別集計は年ごとに区別し、日付ラベルに年を表示します。
- Knowledge は `memory-wiki` vault と local governance metadata を使用。
- 同名の知識ソースは別ページとして取り込み、既存ページへの新規作成は競合として扱います。中断した承認済み変更は Wiki の記録済み結果から再開します。削除したプリインストールスキルは再起動後も復元されません。
- 監視フォルダーは追加・変更・削除を版付きの審査候補へ同期し、停止中の変更も再走査します。
- チャットの Research は、実際に残った引用が各質問への回答を裏付けるかを確認します。一部の質問で根拠が不足または矛盾していても、裏付けのある他の回答は保持し、未解決の質問を表示します。任意のベクトル検索や再ランキングが無効でも、語句検索で得た検証済みの根拠が十分なら Research は完了します。Research の各ステップを展開すると、クエリの由来、取得したソースと検索レーン、支持判定、フォールバック理由、DCS に保持された証拠を確認できます。Wiki 検索では、費用を事前に確保できる場合に設定済みのリモート埋め込みや再ランキングを使用します。Memory または All の Research では共有メモリの現在の語句索引だけを使い、keyword-only フォールバックと同じリクエストの検索予算を記録します。
- 設定 → モデルとサービス → ナレッジ運用では、保存済み設定、コンポーネントの状態、直近の検索を分けて表示します。実行詳細から、有効なベクトル空間、実際の検索経路、フォールバック、DCS が保持したソース数を確認できます。
- オフラインのチャンク分割と DCS 比較では、完全なソース JSON と原文を保持し、重複するソース項目だけを省くプロンプト形式を明示的に選べます。回答のペア比較では実際のメッセージとリクエスト本文を固定し、保存されたリクエストと応答を照合します。再現手順・結果は[証拠単位の実験](docs/dev/project-rag/EVIDENCE-UNIT-EXPERIMENTS.md)を参照してください。
- Memory の候補は現在のセッションに属する agent と provider を使用します。Research をキャンセルするとメモリ検索の待機を終了し、対応するリモート embedding リクエストとローカルの QMD 検索プロセスを中止します。`memory_search` は 15 秒の期限に達した時点で検索をキャンセルします。Runtime Lessons は候補の返却と表示記録の前にソースのバージョンを再確認します。
- Librarian は許可済みの証拠と制限された会話履歴を設定済み Gateway モデルへ渡し、原文引用と版を検証します。部分読み取り、既知の矛盾、拒否されたソースの表示理由、モデル失敗を明示します。回答を草稿として保存すると、矛盾と拒否の詳細を許可済みソースの来歴とともに保持します。Studio はレビュー用の抜粋草稿を保存します。
- ナレッジベースの質問と回答はメインチャットと同じ書式で表示されます。最新の回答の下にいるオレンジ色のアシスタントは、待機中にクリックするとなでられます。会話を最小化しても、画面の隅のしぐさで検索の進み具合がわかります。
- チャット入力欄の「ナレッジの会話履歴」から以前の会話を再開できます。回答の下の本のアイコンでその内容について質問でき、ナレッジの回答の下にある送信ボタンで質問、回答、出典を表示中の送信先に渡せます。
- メッセージの先頭に `@knowledge` を入力すると、アシスタントの現在の作業を表示します。続けて質問を書くと、その場で検索できます。キャラクターと操作履歴に、検索、出典の読み取り、回答作成、引用の確認が表示されます。
- 中国語検索、長文の制限付き続読、provider 別 embedding キャッシュ、版に紐付く Steward 所見を実装しています。任意の公開 GitHub ディレクトリ接続は更新と撤回を Inbox へ送ります。他の SaaS 接続は未実装です。
- Log、trace、screenshot、Task Forest、handoff は明示的に curated されない限り local working data。

Local storage は offline execution を意味しません。Online model、channel、browser、external tool は設定に従って data を受け取ります。Credential や private transcript を commit / public issue に含めないでください。

VerseBrowser: インストール・開発・ビルド時に組み込みモジュールを自動コンパイルします。81 メソッドの契約は Electron の 81 機能の実装を意味しません。[呼び出し方法とドライバー制限](packages/README.md#versebrowser-integration-and-invocation)を参照してください。プライベートネットワークへの移動は Main がセッションと origin に結び付けて承認します。agent による検証も Main で承認を実行し、呼び出し側の承認マーカーではアクセス権を付与しません。完全アクセスは承認時のタブと origin に限定されます。読み取り中に承認が変わった場合、ネットワーク詳細、リクエスト比較、パラメーター候補と JS 断片を自動的にマスキングします。JS、SourceMap、リプレイのバックグラウンド通信にも同じ profile のネットワークポリシーが適用されます。リプレイ承認は一度の送信で消費され、応答を失っても再利用できません。URL、ヘッダー、リクエスト本文の認証情報フィールドは草案の作成前に拒否します。キャンセルと一時停止は現在の実行を中断し、古いコールバックが再試行を上書きすることを防ぎます。ナビゲーションの失敗時は待機状態を解放し、次の移動を独立して実行します。ブラウザーセッションを閉じるとプライベートネットワークの承認を直ちに取り消し、元のウィンドウの終了確認後にリソースを解放します。遅れて返る開始結果は、取り消した承認を復元したり、新しい承認を上書きしたりできません。

<a id="development"></a>

## 開発と検証

並行開発のエージェントは[共有実行キュー](scripts/resource-queue/README.md)でリソースを申請し、メモリ上限と実行証跡を検証します。Task Forest の照会には最新の実行状態と、証跡より古い要約の表示が含まれます。

| Command | Purpose |
|---|---|
| `pnpm dev` | Resource/runtime を準備し Electron 開発起動 |
| `pnpm run build:vite` | Renderer / Electron bundle build |
| `pnpm run build:runtime` | Embedded runtime build + Gateway startup smoke |
| `pnpm run typecheck` | VerseBrowser 宣言を生成してから node/web/test 全型チェック |
| `pnpm run lint:check` | Lint のみ。file は変更しない |
| `pnpm test` | Root test group と selected regression |
| `pnpm run test:recovery:light` | 単一 worker で Harness の遅延読み込みと中断後のバイトコードキャッシュを検証 |
| `pnpm run test:recovery:tiny` | Node 単一プロセス、96 MiB ヒープ上限でワークスペース別名、ネイティブ SDK 境界とプラグイン読み込み設定を検証 |
| `pnpm run test:e2e` | Build + Electron Playwright |
| `pnpm contract:check` / `pnpm i18n:lint` | Host contract / 4 言語 coverage |
| `pnpm run harness:ci` | Repository Harness baseline |
| `pnpm run repo:artifacts:check` | Source / evidence / archive boundary |
| `pnpm run docs:policy:validate` | Documentation policy validation |

Task spec：

```bash
pnpm harness context --spec <task-spec>
pnpm harness validate --spec <task-spec>
pnpm harness run --spec <task-spec> --dry-run
```

UI change では Electron E2E と en/zh/ja/ru の string を追加します。Communication path の変更では `pnpm run comms:replay` と `pnpm run comms:compare` も必要です。Build success、install success、release authorization は別の事実です。

[個人 Agent QA シナリオ集](openclaw_runtime/qa/README.md)は、スクリプト provider で十項目の Gateway シナリオを実行し、最終状態を決定的に検証します。ソース実行環境の証拠は制御フロー、拒否、復旧を対象とし、実モデル品質とパッケージ動作には個別の検証ゲートがあります。

[Responses 検証契約](harness/specs/tasks/product-acceptance-space-bunny.md)は、ローカルサービスの推論後の本文、一度のツール往復、会話分離、中断と provider 障害を対象にします。中断した Responses stream は正常完了にも、不完全な引数でのツール実行にもなりません。この検証はモデルやリリースの承認ではありません。

[主要製品機能の検証マトリクス](harness/specs/tasks/product-acceptance-matrix.md)は、九つのユーザーフローを固定したテストソースに対応付け、各バッチの実行結果と残りの検証項目を記録します。逐次バッチは `--build-proof` で同じ検証済みビルドを再利用でき、実行時間の上限は各テストに宣言されたタイムアウトから算出します。

完全な gate map は [development and validation](docs/modules/development-and-validation.md) を参照してください。

<a id="troubleshooting"></a>

## トラブルシューティング

| Symptom | Check |
|---|---|
| Knowledge が `unknown method: wiki.status` | Knowledge の設定でプラグインの読み込みと `memory-wiki` を有効にして、vault を初期化します。既存のプラグインポリシーが有効化を妨げる場合は、設定操作が理由を返します。 |
| pnpm version / install failure | Node.js 24.x、固定 pnpm、2 つの dependency workspace、lockfile を確認。 |
| Electron executable がない | `node node_modules/electron/install.js` と download connectivity を確認。 |
| Gateway が unavailable | Settings → System & Runtime と log を確認。Doctor の後で Doctor Fix。 |
| Provider / channel unavailable | Auth、model、plugin enablement、account、proxy、real request/delivery evidence を確認。 |
| Tool write / command が blocked | Workspace root、permission mode、path boundary、Inbox approval を確認。 |
| E2E が stale runtime | `pnpm run build:runtime`。App source も変更した場合は再 build。 |
| Headless Linux Electron failure | Display server を用意。例：`xvfb-run -a pnpm run test:e2e`。 |
| VerseConf PPTX export failure | Plugin と 3-record template limit を確認。長い outline は Markdown。 |

<a id="documentation"></a>

## ドキュメント

| Topic | Entry |
|---|---|
| Module-by-module implementation | [Module deep dives（中国語）](docs/modules/README.md) |
| Architecture / data flow | [Architecture guide](docs/architecture-overview.md) · [Runtime control planes](docs/dev/runtime-control-planes.md) |
| Product boundary / default | [Product semantics](docs/clawx-product-semantics.md) · [Default configuration](docs/dev/default-config-matrix.md) · [Component matrix](docs/dev/component-disposition-matrix-20261021.md) |
| Knowledge / context | [Knowledge system](docs/enhancements/knowledge-persistence/README.md) · [Context Runtime Kit](docs/context-runtime-kit/README.md) · [Context orchestrator](docs/dev/context-orchestrator.md) · [Memory control plane](docs/dev/memory-control-plane.md) |
| Agent / task | [Role-first design](docs/role-first-design.md) · [Multi-agent orchestration](docs/multi-agent-orchestration/README.md) |
| VerseGit / VerseShell / VerseBrowser | [VerseGit](docs/dev/versegit-validation-layer/README.md) · [VerseShell](docs/dev/verseshell-foundation/STATUS.md) · [VerseBrowser](packages/README.md) |
| Development / evidence | [Development docs](docs/README.md) · [Agent Dev](docs/agent-dev-control-plane.md) · [Repository layout](docs/dev/repository-layout.md) · [Harness](harness/specs/) |

Historical plan と acceptance snapshot には固有の日付と candidate があります。現在の動作は source、default manifest、fresh evidence から判断してください。

## コントリビューションとライセンス

変更範囲を明確にし、関連 validation を提供してください。Behavior change では 4 root README と `docs/modules/` の該当 module を同期します。Interface、default、security boundary、user entry の変更では product semantics、default matrix、Harness spec も確認します。

Verse Claw は [OpenClaw](https://github.com/openclaw/openclaw) と ValueCell team の ClawX を基盤にしています。Repository は [MIT License](LICENSE) を使用します。Bundled component は各自の license/source obligation を保持します。詳細は [VerseShell notices](resources/verseshell/SOURCE.md)。一部 conversation/workspace interaction（web search source card を含む）は Swami Malode の [Rare UI](https://rareui.com) を基にし、attribution は `src/components/rareui` に保持されています。

### 永続タスクの実行

タスクのキャンセルは担当の実行と未確定の操作が終了するまで待機します。復元したセッションは識別情報を検証してタスクの関連付けを保持します。読み取り専用の分岐でも会話履歴を参照でき、遅れて届く応答は元のセッションとワークスペースに反映されます。

既存タスクを持つローカルワークスペースは初回設定でも元の環境を保持し、Git の自動初期化によるセッション復元の失敗を防ぎます。

子エージェントの詳細は、表示中のセッションに対応するタスクの受け入れ状態を担当 owner から読み取ります。タスク owner が検証済みの証拠を承認した後、更新して承認結果を確認できます。検証記録とタスク owner の承認を個別に表示し、台帳の worker リンクから対応する transcript パネルを開けます。

Task Ledger → 永続タスクは、会話履歴とは独立して目標・制約・受け入れ条件を保存します。同一リポジトリのローカル Git ワークツリーは担当情報を共有します。管理対象ツールの実行前に担当を確認し、モデル要求の前に目標を復元します。ファイル内容の完全一致、または入力ファイルを指定したコマンドで検証できます。コマンドには既存のツール権限が適用されます。[設計文書](docs/dev/durable-task-system/PLAN.md)を参照してください。

プロジェクト担当のセッションで計画を依頼できます。タスクパネルには保存済みのタスク、計画の版、次の作業、暫定の前提、未決事項が表示されます。計画を改訂しても、以前のタスクと受け入れ記録は残ります。
次の作業を依頼すると、担当者は前提タスクの検収が済んだ最初の子タスクを計画順に引き受けます。同じプロジェクトで別の計画タスクが実行中または検収待ちの場合は、その完了を待ちます。
計画のタスクメニューから「次の計画タスクを割り当てる」を選ぶと、ワーカーが1件のタスクを開始します。プロジェクトのトークンまたは費用の予算を設定してください。ロールとモデルは現在の設定に従います。
ワーカーの完了後、開始したコーディネーターが自動的に結果を受け取ります。再試行では元のセッション世代を保持します。世代交代や引き継ぎ後の古い通知はモデル呼び出し前に拒否され、後任は保存済みのタスクチェックポイントから続行します。
Gateway の再起動後、以前のプロセスが終了し、タスクの実行権が有効で処理結果の未確認項目がなければ、コーディネーターは保存済みのチェックポイントから中断した実行を再開します。
新規の割り当てを一時停止しても、進行中の実行は継続し、タスクのキャンセルや処理結果の確認はできます。実行を停止してもタスクとチェックポイントは保持されます。
割り当て済みのタスクをキャンセルするとワーカーが停止し、遅れて届く結果で担当者が再開することはありません。ワーカーが失敗し、処理結果がすべて確定すると、未検収のチェックポイントを残して実行権を解放します。担当者は予算内で独立した着手可能なタスクを続行できます。

管理対象のワークツリーを回収する前に、過去の成果物を検証済み Git 参照で保持し、元のタスク履歴に保持記録を追加します。チェックアウトを削除した後も、agent は検証結果を追跡して成果物を読み取れます。実行中のタスク、未確定の効果、対応するスナップショットがない成果物がある場合はワークツリーを保持します。

無視されたファイル、Git インデックスのフラグで隠れた編集、保持先の検証済みコピーがない in-process ファイルと権限は回収時に保持します。Git とストレージの削除入口は同じインデックス検査を使います。未削除と確認できた変更ファイルの拒否は再試行でき、削除結果が不明な場合は実行予約を保持します。

Git とストレージからの削除は、最終の所有確認とネイティブ削除をタスクの作成・取得と同じ実行ドメインロックで直列化し、削除中のチェックアウトに新しいタスクが割り当てられることを防ぎます。

暗黙の main agent のモデルや名前を変更してもワークスペースの継承を維持し、その後のプロジェクト切り替えを実行先に反映します。明示された agent のワークスペース設定は保持します。

一覧は検索、状態フィルター、追加ページの読み込みに対応します。Agent は関連タスクを提案し、親の目標と制約を保ったまま依存関係のある子タスクへ分解できます。計画の取消は実行中の処理の確定を待ちます。受け入れと復旧は既存の runtime owner の記録を確認します。

タスクは agent が管理します。タスク行は入力欄上の実行トレイにまとめ、目標、控えめなステップ数と必要な操作を1行に表示します。クリックすると実行中のステップを展開し、終了した計画は会話の要約に残ります。今回のステップが完了してもタスクの検証状態を維持し、検証済みのタスクは1行の記録に折りたたまれます。メニューでタスクIDのコピー、台帳の表示、タスク行の非表示を操作できます。知識のソース、呼び出しモード、検索方式は書籍アイコンのメニューにまとめられ、ローカル以外の検索方式は入口に表示されます。待機中のメッセージと失敗は入力欄内に表示し、チェックポイントと介入記録は必要に応じて開きます。タスクの初回読み込みに失敗した場合は、その場で再取得でき、下書きも保持されます。空のタスク範囲はヘッダーを占有しません。変更のレビューとバックグラウンド作業はセッション状態から確認できます。 入力欄はモデル名をそのまま表示し、幅が足りない場合だけ1行の省略表示にします。完全な名前はツールチップとモデル一覧で確認できます。送信、停止、再開は同じ円形ボタンと高コントラストのアイコンを使います。入力欄の角は22px、送信済みメッセージは12pxとし、不透明な面と細い境界線を使います。

新しい会話の開始前に、プロジェクトと検索可能なブランチ選択を表示します。実行が始まると閉じ、履歴のある会話では表示しません。新しい空の会話で再表示し、タスクの進捗は実際の状態に応じて表示します。ディレクトリと作業ツリーの操作は「その他」から開きます。設定を開き「作成して開く」を選ぶと、自動命名したブランチで作業ツリーを作成できます。名前と開始ブランチは必要に応じて変更できます。元のディレクトリに戻ると会話と下書きを復元します。タスク行も同じトレイにまとめ、入力欄には22pxの角丸と不透明なグレーの面を使用します。作成中は保存・作成・会話表示の段階をその場に表示します。現在の会話に留まることもでき、作成後は下書きと作業ツリーを開く入口を保持します。

復旧の実装と証拠：任意の execution writer は TaskFlow にツールの実行フェーズを保存し、副作用の前に CAS で実行権を取得します。owner が許可した処理のみ再開します。lifecycle と execution の両 writer で `taskflow` を明示する必要があり、既定値は `legacy` のままです。不明な副作用は照合が必要です。追加修正では保留応答のrun所有関係と起動時の復旧順序を修正しました。[検証状況](docs/dev/recovery-contract/FOLLOWUP-20261106.zh-CN.md)を参照してください。[2026-11-05の評価](docs/dev/recovery-contract/FINAL-20261105.zh-CN.md)では60件のlive回答と30件の主障害試行を保存しています。候補の状態分類は改善しましたが、固定レイテンシ基準はFAIL/NO-GOです。

サブエージェントの復旧は、`OPENCLAW_RECOVERY_AUTHORITY_MODE=authority` と両 writer の `taskflow` 設定で、RPC の前に判断と試行予算を保存します。不明な結果は照合状態として保持します。復旧ツールのイベントも同じ実行の購読処理に渡され、送信記録と完了状態を更新します。[復旧の準入ガイド](docs/dev/recovery-contract/GA-READINESS-20261106.md)を参照してください。

管理対象ワークツリーの統合は、既存の Coding ジャーナルで削除、名前変更、バイナリ内容を保持します。永続レシートで重複完了と再起動を照合し、統合先の内容が変わった場合は上書きを拒否します。 未申告のローカルファイルやGitで無視されたファイルは、クリーンアップ時にも保持されます。実行権限の変更は統合前に拒否されます。

独立レビューを必要とするタスクでは、提出した候補を読み取り専用のレビュー担当が確認します。許可されたタスクは一度修正でき、チェックと新しいレビューを経て検収されます。レビューは提出したファイルに紐づき、修正回数は再起動や引き継ぎ後も保持されます。

サイドバーの「システム概要」では、各プロジェクトの計画、次の作業、担当者、検証の参照を個別に確認できます。プロジェクト名から担当セッションを開けます。更新に失敗した場合は確認日時付きの前回の状態を保持し、帰属を確認できないリソース使用量と費用は不明と表示します。

プロジェクトの継続コンテキストは紐付いたタスクの承認済み情報を読み、送信前に担当者の識別情報を再確認します。引き継ぎ後も目標、制約、判断待ち事項、進捗、成果物参照を保持します。ファイルの欠落や変更を明示し、重要な情報が予算を超える場合は理由を示して送信を停止します。

圧縮と引き継ぎの投影は、構造化された各項目の検証状態、否定的な結論、一時的な適用範囲、個別の証拠参照を保持します。承認済み Working Context は元の担当者の状態を保ち、制約の改訂は置き換えた記録との関係を保持します。現在のターンとの一致を確認できない一時的な制約は、履歴参照として保持します。

システム概要から、アクティブな作業場所を切り替えずに、紐付いたプロジェクトの次のタスクを割り当てられます。権限と予算は対象プロジェクトに従います。全体の一時停止は新しい割り当てと管理下の操作を止め、受付済みの操作は完了できます。個別プロジェクトの再開では全体の停止を解除できません。

プロジェクト専用 Agent の設定を型付き変更としてプレビューできます。料金が確認済みで費用が増えない既存モデル、ツール制限の追加、コンテキスト上限の削減を扱います。適用後に Runtime 世代と読み込み済み値を確認し、失敗時は変更対象のフィールドだけを戻します。再起動後もプロジェクトカードから未確定の操作を復旧できます。

Mission の経験は元のセッション、出典参照、24時間の有効期限に結び付いた審査候補になります。承認後は Mission Control とメインチャットが元のセッション内で利用できます。コールド保存でも24時間の期限が適用され、撤回・置換・期限切れ後は再利用しません。モデルへの実際の挿入は共有コンテキスト予算にも従います。パネルは現在のセッションのライフサイクルイベントを反映します。応答待ちでも実行中の Mission を一時停止またはキャンセルでき、遅れた実行応答が届いた場合も確定した制御状態を保持します。 Runtime は一時停止、キャンセル、再開の確定後に古い tick の続行を終了し、実行の証拠を保持します。デフォルト Agent またはセッションが変わると Mission 表示をリセットし、遅延応答は元のセッションに紐付けます。 ロール一覧はパネルを開いたときに読み込み、空の一覧は再表示または手動更新まで待機します。

タスク台帳は永続タスクの簡潔な一覧を開きます。各行には目標、状態、次のステップを表示し、担当・受け入れ条件・操作は詳細で開きます。タスクレポートは記録された所要時間を要約し、使用量と完全な記録を詳細に表示します。システム概要も同じ一覧の階層でプロジェクトの目標、進捗、証拠、設定をまとめます。

同じモードのメインセッションも共通の準入を使い、既存の3回の復旧予算を保持します。Session owner は応答データの送信前に出力境界を記録し、不明な出力と保留応答を照合のために保持します。

完了した復旧は元の準入 ID による再実行を拒否します。未完了コマンドのモデル fallback は同じ準入を保持し、すべての試行と永続化が終了してからコマンド全体の最終状態を保存します。

統一復旧モードでは、Session の保留応答を既存の durable send intent に結び付けます。キューは判断と消費した試行回数を送信前に保存し、不明な結果を照合用に保持します。確認済みの送信は再送せず確定し、応答の削除時に生成 run、Session 世代、本文、intent を照合します。既存の5回上限とバックオフを維持します。キューへの書き込みに失敗した場合は送信を停止します。照合は元の owner を取得・解放し、送信試行の予算を消費しません。

統一復旧モードの ACP は、元の要求、実行時 ID、出力境界、消費した試行回数を既存の ACP 行に保存します。新しい handle と backend fallback は同じ準入を使用し、コントローラー再起動後も backend ごとの既存の2回上限を保持します。Core が turn 未開始を確認した場合に再開し、不明な結果は照合用に保持、完了済み要求は再実行せず確定します。

同じプロセス内の turn claim は ID の後処理が終わるまで保持します。SQLite による claim の解除が失敗しても元の試行予算を保存し、再構築したコントローラーは未開始と確認できる要求を続行します。不明な結果は引き続き照合します。

ensure/status の ACK が失われた場合、既存の ACP 行と現在の Session 世代からコミットを確認します。Goal-wake も同じ authority を使って元の durable helper と task を照合します。nonce と Session epoch を検証し、ファイル削除前に task の終端を保存します。再起動後は既存の Mission CAS で未処理の wait を進め、元の helper を保持します。

現在のセッションの実行タスクとライフサイクル操作が終了すると、手動圧縮を利用できます。

`runtime.contextFamily.workingView.enabled` を明示的に有効化すると、`context_read` で現在のリビジョンと出典 pin を取得し、`context_update` で次のモデル呼び出しに使うノートやツール結果を整理できます。送信前に元のタスクと権限を再確認し、投影と実際の送信観測を別々に記録します。設定と制約は[コンテキストモジュール](docs/modules/context-and-memory.md)を参照してください。

グローバルセッションの分岐とコマンド hook は指定された agent を使い、未指定の場合は設定の既定 agent を使います。

初回と更新時の圧縮要約は、ユーザーが指定した有効な事実を元の文のまま保持します。[2026-11-16 の復旧検証](harness/specs/fixtures/recovery-contract-eval/ga-20261106/final-candidate-6115256e-20261116/REPORT.zh-CN.md)では、回帰 505 件、事実 120/120 件、candidate の故障後終端 15/15 件が通過し、legacy の二回の実行は全 15 スロットで一致しました。GA は NO_GO です。復旧 P50/P95 は 17.439/83.204 秒で、ビルド時間とソース行数のゲートも未達です。

セッション詳細の連携ヒントでは、元のタスク依存関係、担当とリース、共通成果物の参照、実行許可の観測を確認できます。操作は元のタスク画面で行い、閲覧によるタスク取得やモデル実行は発生しません。

分岐とタスク移管は、連携資料の元の版への参照を上限付きで保持します。セッション詳細で出典と既存の引き継ぎ・移行の段階を確認し、元の資料を開いて既存の操作画面から復旧できます。

同じアプリウィンドウの再読み込みで連携メッセージの下書きと確認済み購読カーソルを復元します。中断した送信は元の ID の受信記録を確認してから再試行します。再接続や閲覧者の変更後は資料を読み直し、出典が無効になった本文は消去します。

保存した下書きは元のセッション世代とともに確認・削除できます。通知の確認位置を保存できない場合は、その購読を一時停止して復旧方法を表示します。

協作メッセージの読み取りは現在のデスクトップセッションに紐付きます。移動やセッション世代の変更時は、メッセージ・タスク文脈・資料の古い読み取り結果を破棄します。移動先から戻った場合も同様です。
