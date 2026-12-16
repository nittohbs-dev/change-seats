# 座席管理アプリ（テスト版）

席決め → 2Dの座席図 → 3Dのバーチャルオフィス（分身が歩く）。ローカルでサーバーを立てて、全員の画面を同期できる。

## 起動（ローカルのサーバー）

`start.bat` をダブルクリック。初めてだけ、Maven（持ち運び版）と部品を自動で用意するので数分かかる。

- ブラウザで http://localhost:8081 が開く（このPCの設定）。
- **初めての起動では、管理者（ID `admin`）のパスワードが、黒い画面に1回だけ表示される。** 控えておくこと。
  決めたパスワードを使うなら、起動前に環境変数 `SEAT_ADMIN_PASSWORD` を設定する。
- **同じ LAN の他の PC からも使える。** 黒い画面に出る `http://（このPCのIPアドレス）:8081` を開く。
  初回は Windows のファイアウォールの許可が必要。HTTP のみ（HTTPS は本番で）。
- プログラムを直したあとは `start.bat rebuild`（起動中のサーバーは先に止める）。
- **このPCでは 8081 で起動する**（http://localhost:8081）。番号は `server/config/application.yml` の `server.port` で変えられる。その時だけ変えるなら、環境変数 `PORT`（例：PowerShell で `$env:PORT = 8082; .\start.bat`）。設定ファイルが無いPCでは 8080。

## できること

- **分身の寄り道**：メインフロアを歩くほか、くつろぎ部屋でソファに寝転んだりボールで遊んだり、会議室で打ち合わせや発表をしたりする。東のロビーから外出すると分身と名前が8〜15秒ほど見えなくなる。席とノートパソコンは残り、分身は同じ出口から戻る。行き先は毎分変わり、1人でも別の部屋を訪れる。着席したばかりの人は次の分から動き始める。
- **バーチャルオフィスの全画面表示**：3D画面の右上にある「全画面」を押すと、今の視点のままオフィスが画面いっぱいに広がる。部屋の切り替えや名前を押してのプロフィール表示もそのまま使える。「全画面を終了」または Esc キーで元の表示に戻る。全画面に対応していない端末ではブラウザ内で広がる。管理画面の3D座席配置図でも利用できる。
- **アカウント登録**：ID は半角英数字 4〜20 文字、パスワードは 8 文字以上。パスワードは BCrypt でハッシュ化して保存。5回続けて失敗すると5分間ロック。
- **全員の画面の同期**：席決め・帰社・名前やプロフィールの変更・お題の登録・0時のリセットが、全員の画面にすぐ反映される（SSE）。分身の動きとセリフは、サーバーの時刻から計算するので、全端末で同じ。
- **保存**：アカウント、名前・課題・取り組み、着席状況が、サーバーを再起動しても残る（PostgreSQL。下記）。
- **分身とコスチューム**はマイページ（アカウント情報）で選べる。「ぬくも」「こむぎ」「しずく」「ももね」と、服装の「いつもの」「スーツ」「コックさん」「忍者」を自由に組み合わせて、回る見本で確認できる。「決定」を押すと全員のバーチャルオフィスに反映される。キャラクターを選んだことがない人は、今の服装のまま「ぬくも」で表示される。選択肢の ID は `web/office-avatar.js`、`web/demo-backend.js` とサーバーの `AccountService` でそろえる。
- **レン**はスーツ姿の人物。ほかの分身に戻すと、以前選んだ服装に戻る。マイページでレンを選んだときと、オフィスにレンがいるときだけ `web/ren.glb` を読み込み、複数人が選んだ場合は形とテクスチャを共有する。モデルの制作には [TripoSR](https://github.com/VAST-AI-Research/TripoSR) をローカルで使用し、関節と動きは `web/office-ren.js` でオフィスに合わせた。アプリの実行に生成用のAIやTripoのアカウントは不要。
- **ノートパソコン**：席が決まると、その席の机（長机・カフェのテーブル）にノートパソコンが置かれ、座っている間は分身がキーボードを打って仕事をする（ときどき手を止めて画面を読む）。置き場所は、3Dの机の上面を調べて自動で決める（`web/office-laptop.js`）。
- **0時の処理**：毎日 0:00（日本時間）に全員が強制帰社し、今日のお題が選ばれる。0時をまたいで止まっていた時は、起動時に補正する。

## 窓から見る姫路

オフィス左下の「窓際へ」を押すと、姫路駅北口のビルの6階（地上約20m）を想定した目線で、大手前通りと姫路城を眺められる。「元の視点へ」で直前の場所に戻る。ドラッグやズームで室内から窓に近づいた場合も景色が見える。管理画面の座席配置図と全画面表示にも対応。

建物の長い窓を城の方向、隣の窓を東の市街地に見立てている。[姫路市の景観資料](https://www.city.himeji.lg.jp/sangyo/0000007085.html)を参考にしたAI生成のイメージで、建物の位置や縮尺は概略。ライブ映像ではない。背景は `web/himeji-north.webp` と `web/himeji-east.webp` の2枚。初期の俯瞰では読み込まず、窓が見える方向から順に読み込む。

## 怪獣ボタン

3Dのバーチャルオフィスの左上に出る赤いボタン。押すと北の窓の外に「モリザウルス」が現れる。ボタンを押した時点で出勤中の分身は、別室や外出先からもメインフロアに集まり、星の杖で力を合わせて戦う。

- 約22秒で決着。勝率は50％で、サーバーの開始時刻から勝敗を決めるので、途中で開き直しても全員に同じ結果が表示される。
- みんなが勝つと怪獣は「やられた〜！」と目を回し、分身は対戦開始から50秒以内に自席へ戻る。
- 負けるとオフィスの床・壁・家具が砕け、全員が画面外へ吹き飛ぶ。画面に復旧までの残り秒数が出て、**敗北から1分後**にオフィスが元に戻り、出勤中の全員が自席に戻る。座席データは変わらず、再読み込みしても復旧時刻は同じ。端末で動きを減らす設定を使っている場合は、吹き飛ぶ動きを省略して壊れた状態を表示する。
- 対戦中は全体が見える視点に切り替わる。手動で視点を変更しなければ、対戦後は元の視点に戻る。

- **押せるのは決められたアカウントだけ**。ID は `server/src/main/resources/application.yml` の `app.kaiju.allowed-ids`（カンマ区切り。今は `xxxxx`）。その時だけ変えるなら、環境変数 `SEAT_KAIJU_IDS`（例：PowerShell で `$env:SEAT_KAIJU_IDS = 'yamada,suzuki'; .\start.bat`）。このPCだけ変えるなら `server/config/application.yml` に同じ項目を書く。
- 変えたら `start.bat rebuild`（`application.yml` を直した時）か、再起動（環境変数・`server/config` の時）。
- 出勤中の人がいるときに押せる。一度押すと4分間は再使用できず、ボタンに残り時間が表示される。サーバーを再起動すると開始時刻はリセットされる。
- デモ版（Vercel）は `web/demo-backend.js` の `KAIJU_IDS` で決める。

## 構成

| 場所 | 中身 |
|---|---|
| `server/` | Spring Boot 3.5（Java 21 以上）。Spring Security・Spring Data JPA・H2／PostgreSQL・SSE |
| `web/` | 画面（HTML／JavaScript／Three.js）と、3Dモデル・席の位置（Blender から書き出し）。Vercel に置くデモ版も同じもの |
| `tools/` | Blender の書き出し（`export_*.py`）、試験（`test-*.mjs`）、起動の補助（`start.ps1`） |
| `SeatApp.java`、`start-simple.bat` | 以前のテスト版（Java 標準機能だけの簡易サーバー）。比較・戻し用 |

画面は、サーバーが `/api/ping` に答えるかで、**ローカル版（サーバーあり）** と **デモ版（サーバーなし。ブラウザ内に保存。Vercel）** を自動で切り替える。

## データベース（PostgreSQL）

このPCには **PostgreSQL 17** がインストール済み（Windows のサービス `postgresql-x64-17`、ポート 5432、PC の起動時に自動で開始）。

- アプリ用のユーザー・データベースは、どちらも `seatapp`。
- 接続先とパスワードは `server/config/application.yml`、管理用（`postgres`）とアプリ用のパスワードは `server/config/postgres-secrets.txt` にある。**このPCだけのファイルで、Git には入らない（`server/.gitignore`）。外に出さないこと。**
- 表（accounts・seats・seatings・topics・daily_topic）は、初回の起動で自動で作られる（`ddl-auto: update`。本番では Flyway などで管理する）。
- `start.bat` は起動前に、PostgreSQL のサービスが動いているかを確認する。止まっていたら、Windows の「サービス」から開始する。
- 中身を見る：`"C:\Program Files\PostgreSQL\17\bin\psql.exe" -h localhost -U seatapp -d seatapp`（パスワードは上のファイル）。
- **H2（ファイル保存）に戻す**：`server/config/application.yml` を削除（または名前を変える）すれば、`server/data/` の H2 を使う。

## Docker で動かす

アプリと PostgreSQL を、2つのコンテナで動かす（`Dockerfile`・`docker-compose.yml`）。今の `start.bat` のサーバー（8081）・PostgreSQL のサービスとは別で、並べて動かせる。

1. Docker Desktop を入れて起動する（WSL2 が必要）。
2. `.env.example` を `.env` にコピーして、`DB_PASSWORD`・`SEAT_ADMIN_PASSWORD` を書く。**`.env` は Git に入れない（`.gitignore`）。外に出さないこと。**
3. プロジェクトの一番上で：

```
docker compose up -d --build   # 作って起動（初回は数分）→ http://localhost:8082
docker compose ps              # 動いているか
docker compose logs -f app     # アプリのログ（Ctrl+C で見るのをやめる）
docker compose down            # 止める（データは残る）
docker compose down -v         # 止めて、データも消す
```

- データは Docker の volume（`dbdata`）に入る。今の PostgreSQL のデータは使わない（空から始まる）。移す時は `pg_dump` で書き出して、`docker compose exec -T db psql -U seatapp -d seatapp` に流し込む。
- プログラムや `web/` を直したら、`docker compose up -d --build` で作り直す。
- ポートは `.env` の `APP_PORT`（既定 8082）。

## 試験

サーバーを起動してから（例：`PORT=8090`）：

```
node tools/test-server.mjs        # 登録・ログイン・ロック・権限・CSRF・画面の出し分け・保存
node tools/test-concurrent.mjs    # 25人が同時に登録・ログイン・席決め（24人が座れて、1人は満席）
node tools/test-sync.mjs          # 24人への即時の通知（1秒以内）と、再接続での追いつき
node tools/test-browser.mjs       # 2つのブラウザ（Edge）で、画面の同期を確認
node tools/test-nav.mjs           # 分身の道（家具を貫通しない）・ルート・セリフ（サーバー不要）
cd server && ..\tools\maven\bin\mvn.cmd test   # 業務ロジックの単体試験（JUnit）
```

## 注意

- 管理画面の「0時の処理を今すぐ実行」は、テスト用。全員が帰社になる。
- 本番にする前に：HTTPS／WSS、DB のバックアップ、`ddl-auto` を使わずスキーマを管理する（Flyway など）、ログイン情報の運用を決める。

## AWS への自動デプロイ

PR を `main` にマージすると、テスト成功後に https://seats.nittohbs.com/ へ自動デプロイします。
再実行・バックアップ・復旧は [CI/CD 手順](docs/ci-cd.md) を参照してください。
