---
title: デモ文書
author: Mitamama
tags:
  - markdown
  - wysiwyg
draft: false
---

# デモ文書

これは **Mitamama** の動作確認用ファイルです。対応している記法を一通り並べています。

## 見出し

見出しは `#` の数で 1〜6 段まで表現できます。

### レベル3の見出し

#### レベル4の見出し

## 強調

_アスタリスクのイタリック_ と _アンダースコアのイタリック_、
**アスタリスクの太字** と **アンダースコアの太字**、
~~取り消し線~~、`インラインコード` がそのまま表示されます。

## リンクと画像

[リンク](https://code.visualstudio.com/) のように書けるほか、裸の URL も自動でリンクになります: <https://code.visualstudio.com/>

![サンプル画像](./img/sample.png)

## 引用

> 引用ブロックです。
>
> > 引用の中に引用をネストできます。

## リスト

- 箇条書きの項目
- ネストもできる
  - ああ
- [x] タスクリスト
- [x] 完了したタスク
- [ ] 未完了のタスク

1. 番号付きリスト
2. 二番目

## テーブル

| No       | 担当     | 状態 |
| -------- | -------- | ---- |
| 同期処理 | 拡張本体 | 完了 |
| 描画     | Webview  | 完了 |

左揃え・中央揃え・右揃えも指定できます。

| 左揃え | 中央揃え | 右揃え |
| :----- | :------: | -----: |
| a      |    b     |      c |
| aaa    |   bbb    |    ccc |

## コードブロック

```ts
function greet(name: string): string {
  return `こんにちは、${name}さん`;
}
```

## 数式

インライン数式: $e^{i\pi} + 1 = 0$ はオイラーの等式です。

ブロック数式（コードブロックと同じく、開いた時点で描画結果が表示されます）:

$$
\left( \sum_{k=1}^n a_k b_k \right)^2 \leq \left( \sum_{k=1}^n a_k^2 \right) \left( \sum_{k=1}^n b_k^2 \right)
$$

> 文中の `$` は数式の区切りとして解釈されます。金額などをそのまま書きたい場合は
> `\$` のようにエスケープします → \$100

## 脚注

本文に脚注をつけられます[^1]。同じ脚注を複数回参照することもできます[^1]。

[^1]: これは脚注の内容です。

## 水平線

---

## mermaidの確認用

```mermaid
sequenceDiagram

    actor  user as ユーザ
    participant  server as サーバ

    user->>server: Hello要求
    server->>user: World応答

```

```mermaid
flowchart TB
    Client((クライアント))
    LB["ロードバランサー"]
    Web1["Webサーバ #1"]
    Web2["Webサーバ #2"]
    DB[("データベース")]

    Client --> LB
    LB --> Web1
    LB --> Web2
    Web1 --> DB
    Web2 --> DB
```

## mermaidの確認用（大規模・複雑なflowchart）

ノード数・分岐・サブグラフが多い、マイクロサービスアーキテクチャの一般的な構成を模した
フローチャートです。特定の業務ドメインには寄せず、ゲートウェイ・サービス間通信・非同期
メッセージング・可観測性といった技術的な構成要素だけで構成しています。ラベルの長さも
わざとばらつかせてあり、`flowchart.wrappingWidth` の既定挙動（長いラベルでノード幅が
自然に広がるか）を確認するのにも使えます。

```mermaid
flowchart TB
    Client((クライアント))

    subgraph edge["エッジ層"]
        CDN["CDN"]
        APIGW["APIゲートウェイ"]
        RateLimiter{"リクエスト数が\n閾値を超えていないか？"}
        AuthN{"認証トークンは\n有効か？"}
    end

    subgraph platform["プラットフォーム層"]
        ServiceRegistry[("サービスレジストリ")]
        ConfigServer[("設定管理サーバ")]
        LoadBalancer{{"ルーティング先の\nインスタンスを選択"}}
        CircuitBreaker{"呼び出し先サービスは\n正常に応答しているか？"}
    end

    subgraph services["マイクロサービス群"]
        ServiceA["サービスA\n(同期API)"]
        ServiceB["サービスB\n(同期API)"]
        ServiceC["サービスC\n(同期API)"]
        ServiceD["サービスD\n(非同期ワーカー)"]
    end

    subgraph messaging["非同期メッセージング"]
        MessageBroker[["メッセージブローカー"]]
        DeadLetterQueue[["デッドレターキュー"]]
    end

    subgraph storage["データストア"]
        DbA[("サービスA用DB")]
        DbB[("サービスB用DB")]
        DbC[("サービスC用DB")]
        Cache[("分散キャッシュ")]
    end

    subgraph observability["可観測性基盤"]
        LogAggregator["ログ集約基盤"]
        MetricsCollector["メトリクス収集基盤"]
        Tracing["分散トレーシング"]
        Alerting["アラート通知"]
    end

    Client --> CDN --> APIGW
    APIGW --> RateLimiter
    RateLimiter -- "超過" --> Alerting
    RateLimiter -- "正常" --> AuthN
    AuthN -- "無効" --> Client
    AuthN -- "有効" --> ServiceRegistry

    ServiceRegistry --> LoadBalancer
    ConfigServer -.->|"起動時 / 設定変更時に取得"| ServiceA
    ConfigServer -.->|"起動時 / 設定変更時に取得"| ServiceB
    ConfigServer -.->|"起動時 / 設定変更時に取得"| ServiceC

    LoadBalancer --> CircuitBreaker
    CircuitBreaker -- "正常" --> ServiceA
    CircuitBreaker -- "正常" --> ServiceB
    CircuitBreaker -- "正常" --> ServiceC
    CircuitBreaker -- "異常\n(オープン状態)" --> Alerting

    ServiceA --> ServiceB
    ServiceB --> ServiceC
    ServiceA --> Cache
    ServiceB --> Cache

    ServiceA --> DbA
    ServiceB --> DbB
    ServiceC --> DbC

    ServiceA -->|"イベント発行"| MessageBroker
    ServiceC -->|"イベント発行"| MessageBroker
    MessageBroker -->|"イベント購読"| ServiceD
    ServiceD --> DbC
    MessageBroker -- "処理に繰り返し失敗" --> DeadLetterQueue
    DeadLetterQueue --> Alerting

    ServiceA -.->|"ログ送信"| LogAggregator
    ServiceB -.->|"ログ送信"| LogAggregator
    ServiceC -.->|"ログ送信"| LogAggregator
    ServiceD -.->|"ログ送信"| LogAggregator

    ServiceA -.->|"メトリクス送信"| MetricsCollector
    ServiceB -.->|"メトリクス送信"| MetricsCollector
    ServiceC -.->|"メトリクス送信"| MetricsCollector
    MetricsCollector --> Alerting

    APIGW -.->|"トレースID付与"| Tracing
    ServiceA -.-> Tracing
    ServiceB -.-> Tracing
    ServiceC -.-> Tracing
```

## 改ページ

PDF に書き出したり印刷したりするときに、好きな位置でページを区切れます。
スラッシュメニューの「改ページ」から入れるか、`<div style="break-before: page;"></div>` を
1 行に単独で書きます。エディタでは区切りの目印として表示されます。

この下に改ページを入れてあるので、PDF では次の見出しから新しいページになります。

<div style="break-before: page;"></div>

## 表示幅・印刷の確認用（長いデータ）

エディタの幅を変えたときや、HTML / PDF に書き出したときに、はみ出したり見切れたり
しないかを確かめるためのデータです。

### 大きな画像

![横長の大きな画像（1920 × 1080）](./img/wide.svg)

本文の幅に合わせて縦横比のまま縮みます。エディタを狭めても、PDF に書き出しても、
四辺の赤い枠が見えていれば見切れていません。

### 縦に長い画像

![縦に長い画像（600 × 2400）](./img/tall.svg)

PDF では 1 ページの高さに収まるよう縮みます。

### 小さい画像と、横に極端に長い画像

![build passing](./img/badge.svg)

バッジのような小さい画像は、引き伸ばさずに実寸で表示します。

![横に極端に長いバナー（2000 × 120）](./img/banner.svg)

### 表の中の長いコード

空白を含まないコードも、セルの幅で折り返されます。

| 種類     | 値                                                                                                  |
| -------- | --------------------------------------------------------------------------------------------------- |
| ハッシュ | `sha256:3f7a9c2b8e1d4f6a0b5c7e9d2f4a6b8c0d1e3f5a7b9c2d4e6f8a0b1c3d5e7f9a`                           |
| URL      | `https://example.com/very/long/path/to/some/resource/that/does/not/break/easily/index.html?query=1` |
| パス     | `C:\Users\someone\AppData\Local\Programs\Microsoft VS Code\resources\app\extensions`                |

### 長い数式

画面では横にスクロールでき、PDF では紙面の幅に収まるよう縮みます。

$$
e^x = 1 + x + \frac{x^2}{2!} + \frac{x^3}{3!} + \frac{x^4}{4!} + \frac{x^5}{5!} + \frac{x^6}{6!} + \frac{x^7}{7!} + \frac{x^8}{8!} + \frac{x^9}{9!} + \frac{x^{10}}{10!} + \frac{x^{11}}{11!} + \frac{x^{12}}{12!} + \frac{x^{13}}{13!} + \frac{x^{14}}{14!} + \frac{x^{15}}{15!} + \frac{x^{16}}{16!} + \frac{x^{17}}{17!} + \frac{x^{18}}{18!} + \frac{x^{19}}{19!} + \frac{x^{20}}{20!} + \cdots
$$

### 縦に長い mermaid 図

PDF では 1 ページに収まるよう縮みます。

```mermaid
flowchart TD
    Start([リリース作業の開始]) --> Branch[リリースブランチを作る]
    Branch --> Version[バージョン番号を上げる]
    Version --> Changelog[CHANGELOG を書く]
    Changelog --> Lint[静的解析]
    Lint --> Unit[ユニットテスト]
    Unit --> Build[本番ビルド]
    Build --> Smoke[スモークテスト]
    Smoke --> Ok{すべて通ったか？}
    Ok -- いいえ --> Fix[直して再実行]
    Fix --> Lint
    Ok -- はい --> Review[レビューを依頼]
    Review --> Approve{承認されたか？}
    Approve -- いいえ --> Fix
    Approve -- はい --> Merge[main にマージ]
    Merge --> Tag[タグを打つ]
    Tag --> Package[パッケージを作る]
    Package --> Publish[公開する]
    Publish --> Announce[リリースノートを公開]
    Announce --> Monitor[問い合わせ・不具合報告を見守る]
    Monitor --> End([完了])
```

## 記法の正規化の確認用

WYSIWYG は Markdown → ProseMirror → Markdown を往復するため、最初に編集すると
記法が remark の出力形式に正規化されます（内容が変わることはありません）。

- アスタリスクの箇条書き

* プラスの箇条書き
  - あああ
    - あああ

1. あああ
2. あああ
3. あああ
4. あああ

_アンダースコアの強調_ と **二重アンダースコアの強調**

| 桁  | の  | 揃っていない | テーブル |
| --- | --- | ------------ | -------- |
| aaa | aaa | <br />       | <br />   |
| a   | bbb | c            | d        |
