# バーチャルオフィスの CI/CD

`main` に PR をマージすると、GitHub Actions が検証済みイメージを既存 AWS EC2 に自動配備します。
公開先は https://seats.nittohbs.com/ です。

| イベント | 動作 |
| --- | --- |
| PR 作成・更新 | Java の単体テスト、分身の経路テスト、配備制御テスト、コンテナの結合テスト |
| main への push | 上記すべてに成功してから本番へ自動配備 |
| Actions → Virtual office CI/CD → Run workflow → main | 最新 main を再検証・再配備 |
| main 以外の手動実行 | 検証のみ |

## 検証から配備まで

1. Java 21 / Maven で JAR を作り、Node.js 24 で分身の経路をテストします。
2. EC2 と同じ Linux ARM64 の Docker イメージを作成。隔離した PostgreSQL を使い、登録・ログイン・CSRF・権限・25 人の同時着席・24 人への SSE 通知を検証します。
3. テスト済みイメージと配備スクリプトを GitHub Actions artifact として 7 日間保存します。
4. ポータルと共用する OIDC ロールで AWS に接続。artifact の実行 ID、コミット、ブランチ、SHA-256 と、その時点の main 先頭を照合します。
5. SSM で EC2 に短時間だけ有効な artifact ダウンロード URL を渡します。GitHub トークンや AWS アクセスキーを EC2 に保存しません。署名 URL は Actions ログではマスクしますが、有効期間中は SSM コマンド閲覧者も利用できます。
6. EC2 でアーカイブの SHA-256 とイメージ内のコミットを検証。既存 DB をバックアップし、アプリだけを更新します。
7. ローカルおよび公開 HTTPS のログイン画面・静的ファイル・ping・未認証 API の 401 を確認し、成功時だけ `current` を更新します。

GitHub の `virtual-office-production` concurrency と EC2 の `deploy.lock` で配備を直列化します。
配備開始直前に main が先へ進んでいた場合は古い実行を失敗にし、最新 main の実行で配備します。
アプリの入れ替え中は短い停止と再ログインが発生します。

## AWS とホストの設定

- リージョン: `ap-northeast-1`
- EC2: `i-0c161373b9f5a8fb3`
- IAM ロール: `github-actions-nbs-portal-deploy`
- 信頼・権限定義: [NBSProject の infra/iam](https://github.com/nittohbs-dev/NBSProject/tree/main/infra/iam)
- 既存設定: `/home/ec2-user/change-seats/.env`
- リリース: `/home/ec2-user/change-seats/releases/<commit>-<run ID>-<attempt>`
- 稼働版: `/home/ec2-user/change-seats/current/REVISION`
- バックアップ: `/home/ec2-user/change-seats/backups/<release>.dump`（root のみ）

ロールは`nittohbs-dev/change-seats` と `nittohbs-dev/NBSProject` の main のみを信頼し、対象 EC2 への RunShellScript と実行結果の取得に権限を限定します。
RunShellScript は対象 EC2 上で root として実行されるため、main の書込権限も適切に管理してください。
Environment を追加すると OIDC の subject が変わるため、信頼ポリシーも合わせて更新してください。

既存の `seat-app-db-1` と `seat-app_dbdata`、共有ネットワーク `seat-app_default` / `nbs-public-proxy` を使います。
`infra/compose.production.yml` はアプリだけを管理し、DB、共有 Caddy、ポータル、つなさくのコンテナを再起動しません。
リリース後に以前のホスト直下で `docker compose up --build` を実行すると CI/CD 外のイメージに戻るため、通常の更新は main へのマージで行ってください。
S3・ECR・CodePipeline など新しいサービスは作成しません。GitHub Actions の実行・artifact 保存と既存 AWS の通信は、それぞれの利用枠・従量料金の対象です。

## LINE WORKS ログインの有効化

本番では管理者も含めて全員が LINE WORKS でログインします。[infra/compose.production.yml](../infra/compose.production.yml) では `SEAT_ORIGIN` の既定値を `https://seats.nittohbs.com` にしています。EC2 の `/home/ec2-user/change-seats/.env` に `SEAT_ORIGIN` が設定済みなら、その値を優先します。URL の追記は不要です。

1. NBSProject の LINE WORKS Client App に既存の Redirect URL を残したまま `https://seats.nittohbs.com/api/auth/lineworks/callback` を追加します。席替えでは本人認証用の `openid` とメンバー照会用の `user.read` を要求します。共用するとポータルと同じ認証情報を扱うため、鍵の保護と更新は両アプリで必要です。
2. 共有リバースプロキシの `seats.nittohbs.com` で、`/api/auth/lineworks/*` のクエリ文字列がアクセスログ・エラーログに残らないよう設定してください。コールバックには認可コードと `state` が含まれます。
3. 共用時は EC2 の `/home/ec2-user/nbs-portal/shared/portal.env` から以下の4項目を読み込みます。席替え用の `/home/ec2-user/change-seats/.env` に認証情報をコピーする必要はありません。

   | 用途 | 共用する Client App の設定 |
   | --- | --- |
   | 本人認証 | `PORTAL_LW_CLIENT_ID`、`PORTAL_LW_CLIENT_SECRET` |
   | メンバー照会 | `PORTAL_LW_SERVICE_ACCOUNT`、`PORTAL_LW_PRIVATE_KEY`（同じ Client App の RSA 秘密鍵、PKCS#8） |

   専用 Client App に切り替える場合は、専用アプリにも上記の Redirect URL を登録し、席替え用ファイルに4項目をまとめて設定します。席替え用ファイルに1項目でも値があれば、そのファイルの `SEAT_LW_*`、次に `PORTAL_LW_*` の順で最初に値があるグループを選びます。選んだグループが不完全な場合は配備を停止します。

   以下の3項目は席替え用ファイルの `SEAT_LW_*`、同ファイルの `PORTAL_LW_*`、`/home/ec2-user/nbs-portal/shared/portal.env` の `PORTAL_LW_*` の順に参照します。管理者にはログイン条件を満たすメンバーの LINE WORKS ユーザー ID を指定します。

   | 用途 | ID の設定 |
   | --- | --- |
   | 所属 | `SEAT_LW_TENANT_ID`、`SEAT_LW_DOMAIN_ID` |
   | 管理者 | `SEAT_LW_ADMIN_IDS` |

4. 変更を `main` に反映すると、テスト成功後に自動配備されます。公開画面で一般ユーザーと管理者のログイン・ログアウトを確認します。

配備スクリプトはログイン用の必須7項目をアプリ内の `PORTAL_LW_*` に渡します。不足があれば稼働中のアプリを入れ替える前に停止します。旧版への自動復旧に備え、設定済みの職級 ID も引き継ぎます。バーチャルオフィスでは職級をログイン条件に使いません。ポータル側の設定変更は不要です。

鍵や管理者一覧を変更した場合も、オフィスを再配備して反映します。確認時は秘密情報が表示される `docker compose config` や `docker inspect` の出力をログやチャットに残さないでください。

## 失敗時と復旧

- 転送・チェックサム・バックアップの失敗時はアプリの更新前に停止します。
- 更新後の疎通失敗時は直前のイメージ ID でアプリを復旧し、Actions を失敗にします。
- DB は現在 Hibernate の `ddl-auto: update` を使用しています。自動復旧はアプリだけです。互換性のないスキーマ変更には別途移行計画が必要で、DB バックアップの復元は自動実行しません。
- 再試行は Actions の `Run workflow` から最新 main を実行します。署名 URL が期限切れになった場合も新しい実行で発行し直します。
- キャンセル・タイムアウト後も SSM が動作中の可能性があります。Actions Summary の Command ID を確認してから再試行してください。
- 以下の手動復旧コマンドは従来の認証用です。LINE WORKS を有効にしたまま復旧する場合は修正を main に反映し、配備スクリプトを通して再配備してください。DB や volume は削除しません。

```sh
sudo -i  # SSM などで既に root の場合は不要
cd /home/ec2-user/change-seats/releases/<復旧先release>
env COMPOSE_REMOVE_ORPHANS=0 SEAT_IMAGE=change-seats:<復旧先commit> docker compose \
  --env-file /home/ec2-user/change-seats/.env -f compose.production.yml \
  up -d --no-deps --no-build --pull never app
bash check-http.sh https://seats.nittohbs.com
```

手動復旧後は `current` も対象ディレクトリに合わせて更新します。
旧イメージとバックアップは自動削除しません。使用容量を確認し、稼働版と復旧対象を残して整理してください。

ポータル `nittohbs-dev/NBSProject` は既存の `Portal CI/CD` が main マージ後の配備を担当します。
両リポジトリは独立して配備されます。
