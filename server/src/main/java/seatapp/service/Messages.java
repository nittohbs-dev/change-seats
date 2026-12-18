package seatapp.service;

import java.util.Map;

/** 画面に出すメッセージ（番号は仕様書の E-xx / I-xx。今のテスト版サーバー・デモ版と同じ） */
public final class Messages {
    private static final Map<String, String> MSG = Map.ofEntries(
            Map.entry("E-01", "IDまたはパスワードが違います"),
            Map.entry("E-02", "このIDは使われています"),
            Map.entry("E-03", "満席です"),
            Map.entry("E-05", "未入力の項目があります"),
            Map.entry("E-07", "文字数が多すぎます（名前は100文字、課題の項目は200文字まで）"),
            Map.entry("E-09", "ログインに続けて失敗したため、しばらくロックされています。時間をおいてお試しください"),
            Map.entry("E-10", "IDは半角英数字の4〜20文字で入力してください"),
            Map.entry("E-11", "パスワードは8文字以上で入力してください"),
            Map.entry("E-12", "コスチュームを一覧から選んでください"),
            Map.entry("E-13", "キャラクターを一覧から選んでください"),
            Map.entry("E-14", "MBTIを一覧から選んでください"),
            Map.entry("E-15", "A・Tは一覧から選んでください"),
            Map.entry("E-16", "キャラクターコードが違います"),
            Map.entry("E-17", "勤務場所を選び直してください"),
            Map.entry("E-18", "移動先が満席のため、変更を保存できませんでした。現在の席はそのままです。"),
            Map.entry("I-01", "管理者アカウントを追加しました"),
            Map.entry("KAIJU-FORBIDDEN", "怪獣ボタンを押せるのは、決められたアカウントだけです"),
            Map.entry("KAIJU-ACTIVE", "前回の対戦開始から4分経つと、また怪獣を呼べます"),
            Map.entry("IG-DISABLED", "Instagramのテスト投稿が有効になっていません"),
            Map.entry("IG-INVALID", "投稿内容を確認してください。キャプションは2200文字までです"),
            Map.entry("IG-PHOTO", "写真には2MiB以内、各辺320〜1440px、横縦比0.8〜1.91のJPEGを使用してください"),
            Map.entry("IG-SLOT", "現在の投稿枠ではこの写真を受け付けていません"),
            Map.entry("IG-DUPLICATE", "公開済みの写真と似ています。別の場所や構図で撮り直してください"),
            Map.entry("IG-TARGET", "アカウントまたは画像がサーバー設定と一致しません。設定を確認してください"),
            Map.entry("IG-VERIFY", "Instagramの接続を確認できませんでした。認証期限とアクセス権を確認してください"),
            Map.entry("IG-FAILED", "投稿を確認できませんでした。再送する前にInstagramで投稿状況を確認してください"),
            Map.entry("IG-INSIGHTS", "投稿の反応を取得できませんでした。認証期限と分析権限を確認してください"),
            Map.entry("IG-PENDING", "まだ集計されていません。時間をおいてもう一度お試しください"),
            Map.entry("IG-TV", "会議室のテレビ用の集計値または縮小画像を確認してください"),
            Map.entry("IG-NOT-FOUND", "このアカウントの公開履歴にない投稿です"),
            Map.entry("AUTH", "ログインしてください"),
            Map.entry("LW-UNAVAILABLE", "LINE WORKSに接続できません。時間をおいてお試しください。"),
            Map.entry("CSRF", "画面の有効期限が切れました。ページを読み込み直してください"));

    private Messages() { }

    public static String of(String code) { return MSG.getOrDefault(code, code); }
}
