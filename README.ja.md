# Agora クリニック予約アシスタント デモ

[English](README.md) | [简体中文](README.zh-CN.md) | [日本語](README.ja.md)

> **Conversational AI v3：** このブランチは `agora-agents` 3 を通じて Agora Conversational AI v3 API を使用します。以前の v2 Engine 版は [`v2` ブランチ](https://github.com/AgoraIO-Community/agora-clinic-appointment-assistant-demo/tree/v2) に残しています。

この文書のみを日本語に翻訳しています。アプリの画面と音声会話は英語です。以下の発話例は英語で話してください。日本語訳は意味を確認するためのものです。

Agora と Next.js で構築したクリニック受付の音声 AI デモです。架空のクリニックについて質問し、受診希望日を相談して、スタッフへの確認事項を整理できます。

**[デモを試す →](https://agora-clinic-appointment-assistant.vercel.app/?utm_source=github&utm_medium=referral&utm_campaign=recipes_top10&utm_content=readme_live_demo_v1)**

**[Agora Recipes で音声 AI デモをもっと探す →](https://recipes.agora.io/topics/popular-use-cases?utm_source=github&utm_medium=referral&utm_campaign=recipes_top10&utm_content=readme_topics_v1#recipes)**

[![Agora](https://img.shields.io/badge/Voice_AI-Agora-099DFD)](https://www.agora.io/en/products/conversational-ai-engine/)
[![Next.js](https://img.shields.io/badge/Next.js-black?logo=nextdotjs&logoColor=white)](https://nextjs.org/docs)
[![MIT License](https://img.shields.io/badge/License-MIT-green)](LICENSE)

[機能](#features) · [技術構成](#tech-stack) · [ローカル実行](#run-locally) · [デプロイ](#deployment) · [使い方](#how-it-works) · [カスタマイズ](#customize) · [よくある質問](#faq) · [関連リンク](#more)

<a id="what-you-can-do"></a>

<a id="features"></a>

## 機能

- **クリニック情報：** 設定済みの診療時間、所在地、診療科、アクセスを確認できます。
- **デモ予約：** 受診区分を確認し、開始時刻を伝えるか空き枠を選んで、予約内容を確認します。音声での確認があいまいな場合は、予約カードで確定できます。メール認証後に予約が見つからない場合は、同じ通話で新規予約ができます。
- **受診の準備：** 実際のクリニックに連絡する前に、必要な情報や質問を整理できます。
- **予約の管理：** サーバーツールで予約、照会、日時変更、キャンセルを行います。音声でキャンセルする場合は「Please cancel my appointment」と伝え、対象の予約を指定してください。サーバーが依頼内容を照合してから、キャンセルの意思を確認します。専用の Cal.com デモカレンダーを使います。
- **予約内容の変更**　音声または **Edit details** で日時、診療科、初診・再診、メモをまとめて変更できます。日時を変更するときは、元の予約と新しい日時をボストン現地時間で伝えてください。患者名の訂正と新しいメールアドレスの認証は画面で行います。内容を一度確認して確定するか、**Keep original** で元の予約を残します。日時だけの変更には Cal.com の日時変更機能を使います。確定済み予約のその他の変更では、新しい予約の成立を確認してから元の予約をキャンセルします。招待とキャンセルのメールが届く場合があります。結果が不明な場合は **Check result** で確認してください。
- **担当者向けの受診内容：** 任意で短い予約理由を伝えられます。Agent が復唱して確認し、サーバーが受診区分と理由を Cal.com の予約メモに保存します。理由は予約カードにも表示されます。
- **再度の通話：** メールの短いコードで確認し、予約番号を覚えずに自分の予約を探せます。
- **予約のまとめ：** サーバーが確認した状態と空き時間を会話に表示します。予約は Cal.com が保存し、ブラウザーで別のカレンダー予定は作成しません。
- **音声と文字起こし：** 受付の応答を音声とテキストで確認できます。
- **フィードバック：** 通話後に使い心地と作りたいものを伝えられます。用途が合わない場合は、開始ボタンの下の **Don't see your use case?** を選びます。セルフホストの場合は、`lib/submit-feedback.ts` で送信先を設定すると回答を収集できます。

<a id="tech-stack"></a>

## 技術構成

- **フロントエンド：**  Next.js、React、TypeScript。
- **音声 AI：**  Agora Conversational AI、Agents SDK、RTC、RTM。
- **モデル：**  Deepgram STT、OpenAI LLM、MiniMax TTS。

<a id="quick-start"></a>

<a id="run-it"></a>

<a id="try-it"></a>

<a id="conversation"></a>

## はじめに

<a id="run-locally"></a>

### npm でプロジェクトを作成

Node.js 24 で編集可能なプロジェクト全体を作成します。

```bash
npx agora-clinic-appointment-assistant-demo@latest my-app
cd my-app
```

続いて、以下の手順で依存関係と認証情報を設定してください。作成先は存在しないか、空のディレクトリである必要があります。生成ツールは依存関係のインストールや認証情報の設定を行いません。`@latest` は npm の最新公開版を使用するため、リポジトリと異なる場合があります。メンテナー向けの説明は [npm リリースと Vercel 自動化（英語）](https://github.com/AgoraIO-Community/agora-clinic-appointment-assistant-demo/blob/main/docs/npm-release.md) を参照してください。

### ローカル実行

Node.js 24、pnpm 9.15.9、Conversational AI を有効にした [Agora プロジェクト](https://console.agora.io/)が必要です。

**1. インストールと設定**

このリポジトリをクローンまたはダウンロードし、そのディレクトリでターミナルを開きます。

```bash
pnpm install --frozen-lockfile

if [ ! -f .env.local ]; then
  cp env.local.example .env.local
fi
```

[Agora Console](https://console.agora.io/) でプロジェクトを作成または選択します。**Manage credentials** を開き、**App ID** と **Primary certificate** を `.env.local` にコピーします（[手順](https://docs.agora.io/en/introduction/console-setup)）。

```dotenv
NEXT_PUBLIC_AGORA_APP_ID=your_agora_app_id
NEXT_AGORA_APP_CERTIFICATE=your_agora_app_certificate
```

デフォルトの音声・言語モデルには別途 API キーは不要です。App Certificate はサーバー専用です。`.env.local` に保存し、ブラウザーのコードに公開しないでください。設定例は [env.local.example](env.local.example) を参照してください。起動前に下記の Cal.com 設定を行い、必須の `CAL_API_KEY` と `CAL_EVENT_TYPE_ID` を入力します。模擬カレンダーへの切り替えはありません。

**2. アプリを起動**

```bash
pnpm run doctor
pnpm run dev
```

[http://localhost:3000](http://localhost:3000) を開き、**Talk to clinic reception** を選んでマイクの使用を許可します。必要に応じて要約を依頼し、終了ボタン（**End session**）で通話を終えます。

各セッションは10分後に自動終了します。続けるには Start again を選択してください。

### Cal.com カレンダーの設定

このレシピのカレンダー連携は Cal.com のみです。自分の [Cal.com 個人アカウント](https://cal.com/pricing)に Google Calendar または Outlook を接続します。無料の個人プランは1人のカレンダー所有者向けです。チームの予約管理には別のプラン要件があります。

1. 専用デモカレンダーと、架空の診療所の場所を指定した **30分・参加者1人の予約タイプ** を作ります。空き時間のタイムゾーンは **America/New_York** にします。このレシピでは1つの予約タイプが1人の担当者を表し、Adult care/Pediatrics や受診区分は受付上の分類です。独立した実カレンダーではありません。
2. 予約の保存先と重複チェック対象をデモカレンダーにし、個人や業務の予定と分けます。
   標準の予約フィールド `notes` を有効にしておきます。サーバーは `bookingFieldsResponses.notes` で読みやすい受診概要を送り、構造化メタデータにも受付区分を保存します。理由は通話者が任意で伝える240文字以内の短い内容で、日時変更時も保持します。架空の例を使い、病歴や通話全文は記録しないでください。
3. [Cal.com 認証ガイド](https://cal.com/docs/api-reference/v2/introduction)に従ってサーバー専用 API キーを作成し、予約タイプ ID を取得します。Git 管理対象外の `.env.local` に設定します。

```dotenv
CAL_API_KEY=your_private_cal_api_key
CAL_EVENT_TYPE_ID=your_event_type_id
AGENT_TOOL_SERVER_URL=https://your-public-demo-origin.example
```

Agora から公開 HTTPS の `/api/clinic` に到達できる必要があります。ブラウザーで localhost を開けても、ツールのコールバックが到達できるとは限りません。複数インスタンスのホスティングでは、セッションと検証制限を共有する `REDIS_URL` も必要です。秘密情報を `NEXT_PUBLIC_*` 変数に入れないでください。

ローカルテストでは `pnpm run dev` でポート3000のアプリを起動し、認証済み ngrok を別のターミナルで `ngrok http 3000` として実行します。ngrok が表示する HTTPS オリジン（例：`https://your-demo.ngrok-free.app`）を `.env.local` の `AGENT_TOOL_SERVER_URL` に設定してください。`/api/clinic` はツール側で付加するため不要です。変更後はアプリを再起動し、新しい通話を開始します。既存の Agent は開始時のコールバックを保持します。通話中は ngrok を起動したままにしてください。コールバックは通話ごとの署名付き Bearer トークンで認証します。URL に認証情報を含めないでください。HTTPS の検証だけでは外部からの到達性は確認できません。

ツールは `lib/agent-tools.ts` で定義し、`enable_tools` とともに Agent の開始設定で Agora に渡します。Agora がこのアプリの HTTP ハンドラーを実行します。現在の LLM は設定済みの OpenAI プロバイダーであり、このレシピは独自の LLM プロキシや `/chat/completions` のツール実行ループをホストしません。

サーバーから UI に通知する場合は、`AGORA_CUSTOMER_ID` と `AGORA_CUSTOMER_SECRET` も設定します。これらは App Certificate とは別の Agora REST 認証情報です。未設定の場合、受付担当が話し始めたときと聞き始めたときに画面を更新します。**Refresh** で手動更新もできます。RTM 設定時はツールの処理後に通知し、ブラウザーが認証済みスナップショットを取得します。再接続と更新で通知漏れを回復し、定期ポーリングは行いません。

開始前にサンプルの氏名と自分で確認できるメールアドレスを入力します。予約は実際のデモ予定を作成し、予約メールを送る場合があります。再度の通話では Cal.com のメールコードをリクエストし、画面のフォームに入力してから照会・日時変更・キャンセルを依頼します。コードはモデルに渡しません。再照会の対象は今後の予約と確認待ちの予約で、過去やキャンセル済みの完全な履歴ではありません。対象は確認済みメールアドレスと設定した予約タイプに限定され、氏名・アドレス・予約番号だけでは他人の予約にアクセスできません。Cal.com の15分の期間内では同じコードが再送される場合があります。他の通話で使用済みなら元の通話を続けるか、15分待ってから再試行します。メール確認は連絡先へのアクセス確認であり、患者本人の身元証明ではありません。メールを使えない場合は受付に連絡し、確認を迂回しないでください。

`AGENT_TOOL_SERVER_URL` は **Agora → ツールサーバー** の呼び出し先を指定するサーバー実行時設定です。ローカルでもデプロイ先でも、この変数名をそのまま使ってください。空または未設定の場合は音声ツールを無効にし、空でない不正なオリジンは設定エラーにします。

標準構成では、同じ Next.js バックエンドが `/api/generate-agora-token`、`/api/invite-agent`、`/api/stop-conversation` と診療所ツールを提供します。ブラウザーは Next.js 経由で Agent を開始・終了し、Agora は設定先の `/api/clinic` を呼んで構造化結果を受け取ります。`DEMO_STATEFUL_API_ORIGIN` は別の設定で、フロントエンドのビルド時に **フロントエンド → アプリ全体のバックエンド** の転送先を決めます。標準構成では空にしてください。フロントエンドを分離しても開始・終了とツールは同じバックエンドに送ります。開始処理が連絡先・チャネル・セッション状態を初期化するため、ツール URL の変更だけでは独立したツールサービスになりません。将来分離するには、明示的なセッション初期化・状態共有の契約が必要です。


<a id="deployment"></a>

<a id="deploy-single-instance"></a>

### Redis なしで1台のサーバーにデプロイ

このデモは **常駐する Node プロセス1つ、または Docker コンテナー1つ** でホストできます。`REDIS_URL` と `DEMO_STATEFUL_API_ORIGIN` は空にします。ローカルと同じメモリ内ストアを使用し、実際の予約は Cal.com が保持するため、Redis アカウントは不要です。

Node.js 24 と pnpm 9.15.9 を使います。既存の認証情報を上書きせず、`env.local.example` を参考に `.env.local` を設定してください。`AGENT_TOOL_SERVER_URL` はサーバーの公開 HTTPS オリジン（`/api/clinic` なし）にし、必要に応じて上記の Cal.com/RTM 認証情報も設定します。

```bash
pnpm install --frozen-lockfile
pnpm run build
cp -R public .next/standalone/
cp -R .next/static .next/standalone/.next/
NODE_ENV=production HOSTNAME=0.0.0.0 PORT=3000 \
  node --env-file=.env.local .next/standalone/server.js
```

既存の Dockerfile は `node server.js` を1プロセスだけ起動します。ビルド時は公開 App ID だけを渡します。`.env.local` はイメージから除外され、実行時に読み込まれます。

```bash
export NEXT_PUBLIC_AGORA_APP_ID=your_public_app_id
docker build --build-arg NEXT_PUBLIC_AGORA_APP_ID -t clinic-demo .
docker run --name clinic-demo --env-file .env.local \
  -p 127.0.0.1:3000:3000 clinic-demo
```

同じホストの HTTPS リバースプロキシからポート3000へ転送するか、コンテナーホストの HTTPS ingress を使用します。**レプリカ1つ・Node ワーカー1つ** に固定し、PM2 cluster、自動スケール、更新時の新旧レプリカの同時稼働は使いません。単一ワーカーの自動再起動は可能ですが、下記の状態消失が発生します。ブラウザー API と Agora コールバックを同じプロセスに送ってください。ブラウザーの sticky session だけでは不十分です。URL が1つでもプロセスが1つとは限らないため、ホストの設定を確認します。

起動後はページと秘密情報を含まない設定応答を確認します。

```bash
curl --fail http://127.0.0.1:3000/ --output /dev/null
curl --fail http://127.0.0.1:3000/api/clinic/config
```

コールバックを設定すると `bookingEnabled` は `true` になります。これは HTTP/設定の準備確認であり、公開コールバック到達性・音声・サービス操作は HTTPS で別途検証します。専用のヘルスチェックエンドポイントはありません。

**再起動時：** 通話状態、確認権限・試行回数・使用済みコード、再試行記録は消えます。Cal.com の実予約は残ります。計画的な再起動前に通話を終了し、新しい通話でメールを再確認して既存予約を取得してください。操作中に停止した場合は、サービス側の結果を確認してから再試行します。プロセス消失後も重複操作防止やコード再利用防止が続くとは限りません。

**フロントエンドを分離する場合：** Vercel などの Next.js フロントエンドで、ビルド時に `DEMO_STATEFUL_API_ORIGIN=https://your-backend.example` を設定します。token/start/stop と `/api/clinic`、`/api/clinic/config`、`/api/clinic/identity` をこの単一バックエンドへ転送します。バックエンドの `AGENT_TOOL_SERVER_URL` は同じバックエンドオリジンにし、秘密情報はそこだけに置き、両方のビルドで同じ公開 App ID を使います。静的エクスポートではなく Next.js の転送機能です。バックエンド側の `DEMO_STATEFUL_API_ORIGIN` は空にします。フロントエンドだけは拡張できますが、状態を扱うリクエストはすべて単一バックエンドへ送ります。

<a id="deploy-to-vercel"></a>

### Vercel へのデプロイ

診療所 API 自体を Vercel で実行する場合は、状態共有のため `REDIS_URL` が必要です。デプロイが1つでも永続プロセスが1つとは限りません。フロントエンドのみを Vercel に置き、上記の単一バックエンドへ転送する方法もあります。

[![Vercel にデプロイ](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2FAgoraIO-Community%2Fagora-clinic-appointment-assistant-demo&env=NEXT_PUBLIC_AGORA_APP_ID%2CNEXT_AGORA_APP_CERTIFICATE&envDescription=Agora%20App%20ID%20and%20App%20Certificate%20from%20Agora%20Console.%20Enable%20Conversational%20AI%20for%20the%20project.&envLink=https%3A%2F%2Fdocs.agora.io%2Fen%2Fintroduction%2Fconsole-setup&project-name=agora-clinic-appointment-assistant-demo&repository-name=agora-clinic-appointment-assistant-demo)

1. ボタンからリポジトリを自分の Git アカウントにクローンし、Vercel に取り込みます。
2. **Next.js** と Node.js 24 を選びます。
3. **Environment Variables** に `NEXT_PUBLIC_AGORA_APP_ID` と `NEXT_AGORA_APP_CERTIFICATE` を設定します。API もここで実行する場合は `REDIS_URL` と `AGENT_TOOL_SERVER_URL`、必要な Cal.com/RTM 認証情報も追加してデプロイします。

Community の公式デモは、GitHub Actions で検証に成功した後に本番へデプロイします。README やドキュメントのみの変更ではデプロイせず、`main` のアプリ、静的アセット、依存関係、ビルド設定の変更で実行します。認証情報、パスフィルター、手動デプロイは[メンテナー向けデプロイ設定（英語）](https://github.com/AgoraIO-Community/agora-clinic-appointment-assistant-demo/blob/main/docs/npm-release.md#production-website-deployment-with-github-actions)を参照してください。本番デプロイの workflow は Community リポジトリでのみ実行します。

<a id="how-it-works"></a>

## 使い方

1. **会話を開始：**  **Talk to clinic reception** を選び、マイクの使用を許可します。
2. **希望を説明：** サービスについて質問し、通常の受診希望を伝えます。
3. **選択と確認：** Agent が空き時間と予約のツールを呼び、サーバーが検証して Cal.com で処理します。
4. **照会と変更：** モデルは構造化された結果を受け取り、UI は同じ予約状態を表示します。既存の Cal.com 予約には先にメール確認が必要です。

### アーキテクチャ

```mermaid
flowchart TB
  Browser[ブラウザーの音声画面] <-->|RTC 音声| Agent[Agora 音声 AI Agent]
  Agent -->|RTM 文字起こしとイベント| Browser
  Browser -->|開始と停止のリクエスト| Server[Next.js サーバー]
  Server -->|RTC と RTM のトークン| Browser
  Server -->|開始と停止| Agent
  Reference[同梱のシナリオ資料] -->|プロンプトのコンテキスト| Server
  Agent -->|予約ツール呼び出し| Server
  Server -->|検証済み操作| Calendar[Cal.com API]
  Calendar -->|構造化された結果| Server
  Server -->|ツール結果| Agent
  Server -->|RTM 更新通知| Browser
  Browser -->|認証済みスナップショット| Server
```

Next.js がブラウザー用トークンを発行し、Agora Agent の起動時にシナリオの指示を渡します。予約 API は Cal.com で空き時間を取得し、予約を管理します。単一 Node プロセスではメモリを使い、複数 API プロセスや Vercel では REDIS_URL で通話状態、操作の再試行記録、検証制限を共有します。ツール結果をモデルに返し、RTM 通知でブラウザーが認証済みスナップショットを取得します。音声予約を有効にするには、AGENT_TOOL_SERVER_URL に公開 HTTPS のオリジンを設定します。詳細は [ARCHITECTURE.md](ARCHITECTURE.md) を参照してください。

<a id="faq-and-limitations"></a>

<a id="faq"></a>

## よくある質問

### 試すにはクリニックのシステムとの接続が必要ですか？

電子カルテや診療所システムとの接続は不要ですが、Cal.com アカウントと専用デモカレンダーの設定が必要です。診療所は架空でも、予約は実際のカレンダー予定になります。Cal.com の設定がない場合は利用不可と表示し、模擬の空き時間には切り替えません。

### 何を質問できますか？

診療サービス、受診準備、予約希望の伝え方を相談できます。例：「I would prefer a morning visit. What should I prepare before contacting the clinic?」（訳：「午前中に受診したいです。連絡する前に何を準備すればよいですか？」）練習には架空の情報を使い、患者識別子や診療記録は不要です。

### なぜクリニックへの連絡が必要なのですか？

架空の診療所であり、医療は提供しません。Agent はデモ予約の作成、照会、日時変更、キャンセルに対応します。予約メールを確認して既存の予約を探すため、番号を覚える必要はありません。氏名やメールアドレス、予約番号だけでは他の人の予約を照会できません。受診する場合は実在の診療所に直接連絡してください。

### 症状について相談できますか？

通常の受付案内や受診準備を相談できますが、診断、処方、検査結果の解釈は行いません。緊急時は911または地域の救急窓口に連絡してください。デモから救援は要請できません。

### 音声セッションを開始できないのはなぜですか？

ブラウザーのマイク権限、入力機器、Agora App ID、App Certificate、Conversational AI の利用権限を確認します。localhost または HTTPS を使ってください。`pnpm run doctor` でローカル設定を確認し、画面のエラーに従って再試行します。

### 会話のコピーを保存できますか？

はい。Inspector で **Export session evidence** を選び、現在または直前の通話を JSON でダウンロードできます。次の通話やページ更新の前にエクスポートしてください。

<a id="customize"></a>

### 実際の業務に近づけるにはどうしますか？

上記の Cal.com アダプターを設定するか、所有者の確認と構造化されたツール結果を保ったまま独自の予約サービスに置き換えます。[RAG](https://docs.agora.io/en/ai/build/custom-model-integration/custom-llm)、[ツール呼び出し](https://docs.agora.io/en/ai/build/tools/custom-tools)、[MCP](https://docs.agora.io/en/ai/build/tools/mcp-tools) で独自のナレッジベースや業務サービスに接続します。 ツールを追加する際は [Agent 設定](app/api/invite-agent/route.ts)で `advancedFeatures.enable_tools` を `true` にします。

### 自分の用途に合わせるにはどうしますか？

用途に合わせて Agent のプロンプト、業務ツール、インターフェースを変更します。

## ライセンスと出典

[MIT License](LICENSE) の下で公開しています。[第三者の権利表記](THIRD_PARTY_NOTICES.md)を保持してください。

<a id="more"></a>

## 関連リンク

- **[Recipes](https://recipes.agora.io/)：** Agora のデモや連携例を探せます。
- **[Docs](https://docs.agora.io/en/ai)：** 音声 Agent の構築と拡張を学べます。
- **[Console](https://console.agora.io/)：** プロジェクト、認証情報、使用量を管理します。

## 予約ワークスペースと字幕

メイン画面には、サーバーが返した日付と時間、仮選択、受診内容を含む確定済み予約が表示されます。時間をクリックしても予約は確定せず、サーバーが検証した候補の選択だけを行います。Agent が内容を復唱し、利用者の確認を得てから予約します。自分の言葉で予約に同意するか、画面の内容を確認して **Confirm appointment** を押します。条件付きの返答では予約は確定しません。確定前に日時や受診内容を変更すると、元の確認は無効になります。空き状況の確認をやり直した場合も、新しい内容を確認してから予約を確定してください。予約を断ると、仮選択が解除され、確認カードが閉じます。日時を選び直すと、新しい確認カードが表示されます。通話中は双方の発話がリアルタイムで表示され、通話後も読み返せます。上にスクロールすると自動追従が止まり、**Scroll to end** で再開できます。Agent は実際の空き時間帯と少数の例を案内し、一覧をすべて読み上げません。

大きな画面では予約パネルの左側に受付ロボットとリアルタイム字幕を表示します。スマートフォンでは字幕の下に通話操作ボタンを配置します。週・月表示から日付を選び、時間候補を6件ずつ確認できます。点はサーバーが返した空き枠を示し、未照会の日付は新たな検索を依頼します。仮選択の確認と予約済みの表示はカレンダーを置き換え、カードを重ねません。字幕は **You** / **AI receptionist** のラベル、アイコン、異なる色で話者を区別します。日時を選ぶ段階でカレンダーが表示されます。確認コードの送信後は入力欄が自動で開きます。小さい画面や拡大文字ではスクロールできます。
