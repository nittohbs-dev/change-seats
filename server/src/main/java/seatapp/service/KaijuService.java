package seatapp.service;

import java.util.Arrays;
import java.util.Set;
import java.util.stream.Collectors;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

/**
 * 怪獣ボタン：押した時刻だけをサーバーで覚えて、全員の画面へ配る（座席図のデータの kaiju）。
 * ブラウザが開始時刻から勝敗を、経過時間から分身と怪獣の動きを決めるので、全員の画面で同じになる。
 * 押せるのは設定 app.kaiju.allowed-ids に書いたアカウントだけ。
 * 覚えるのはメモリの中だけ（サーバーを再起動すれば、何も起きていない状態に戻る）。
 */
@Service
public class KaijuService {
    /** 押してから、次に押せるようになるまで。対戦終了後の待ち時間も含む。 */
    public static final long ACTIVE_MS = 240_000;

    private final Set<String> allowed;
    private final SeatingService seating;
    private volatile long startedAt = 0;

    public KaijuService(@Value("${app.kaiju.allowed-ids:}") String allowedIds, SeatingService seating) {
        this.seating = seating;
        this.allowed = Arrays.stream(allowedIds.split(",")).map(String::trim).filter((s) -> !s.isEmpty()).collect(Collectors.toSet());
    }

    public boolean allowed(String accountId) {
        return accountId != null && allowed.contains(accountId) && !seating.inKomorebi(accountId);
    }

    /** 怪獣を出す。押せない人は 403、再使用までの間は 409。 */
    public synchronized long start(String accountId) {
        if (!allowed(accountId)) throw new ApiException(403, "KAIJU-FORBIDDEN");
        long now = System.currentTimeMillis();
        if (now - startedAt < ACTIVE_MS) throw new ApiException(409, "KAIJU-ACTIVE");
        startedAt = now;
        return now;
    }

    /** 押してから ACTIVE_MS の間は押した時刻、それ以外は null */
    public Long activeSince() {
        long s = startedAt;
        return s > 0 && System.currentTimeMillis() - s < ACTIVE_MS ? s : null;
    }
}
