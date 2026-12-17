// イベント名と件数だけを短いセリフに変換する。CLIの出力や自由文は表示しない。
const lines = {
  CAPTURING: '撮影中です。こっちを向いて！',
  PHOTO: 'オフィスを撮影しました！',
  PHOTO_USED: '撮った写真が公開されました！',
  DRAFT_USED: '書いた原稿が公開されました！',
  CHECKING: '投稿先を確認中',
  WRITING: '投稿文を作成中',
  CODEX_ANALYZING: '写真を見ながら原稿を作成中',
  CODEX_DONE: '投稿文ができました！',
  PREPARING: '写真を準備中',
  PUBLISHING: 'Instagramに投稿中',
  PUBLISHED: 'Instagramに投稿しました！',
  FAILED: '投稿を見送りました',
  UNKNOWN: '公開結果を確認できません',
  ANALYZING: '投稿の反応を分析中',
  MEASURED: '反応を集計しました！',
};

export function messageFor(kind, delta) {
  if (kind === 'LIKES' || kind === 'FOLLOWERS') {
    if (!Number.isSafeInteger(delta) || delta <= 0) return null;
    const count = delta.toLocaleString('ja-JP');
    return kind === 'LIKES' ? '♥ いいねが' + count + '件増えました！' : 'フォロワーが' + count + '人増えました！';
  }
  return typeof kind === 'string' && Object.hasOwn(lines, kind) && delta == null ? lines[kind] : null;
}

// 同じキャラを使う別の席にも別々の仕事が届く。席のない旧通知だけはキャラ単位で1人を選ぶ。
export function createOfficeActivity(actors, log) {
  const active = new Map(), lastAt = new Map(), seen = new Set();
  function receive(event, now) {
    if (!event || typeof event.id !== 'string' || !event.id || seen.has(event.id) ||
        !Number.isSafeInteger(event.at) || Math.abs(now - event.at) > 90000) return;
    const { id, avatar, kind, delta, at, seatId } = event;
    if (seatId != null && (!Number.isSafeInteger(seatId) || seatId < 1)) return;
    const actor = actors.find(a => a.id === avatar);
    const text = messageFor(kind, delta);
    const key = avatar + ':' + (seatId ?? '');
    if (!actor || !text || at < (lastAt.get(key) ?? 0)) return;
    seen.add(id);
    if (seen.size > 100) seen.delete(seen.values().next().value);
    lastAt.set(key, at);
    const reaction = kind === 'LIKES' || kind === 'FOLLOWERS';
    const tone = reaction ? 'heart' : kind === 'FAILED' || kind === 'UNKNOWN' ? 'warn' : 'work';
    log({ actor, text, tone, at, kind, seatId });
    const old = active.get(key);
    // 集計結果の直後に「集計完了」が来ても増加数を読めるようにする。
    if (kind === 'MEASURED' && old?.tone === 'heart' && old.until > now) return;
    const keep = { CAPTURING: 30000, WRITING: 65000, CODEX_ANALYZING: 65000, PREPARING: 30000, PUBLISHING: 14000, ANALYZING: 30000 };
    const until = at + (keep[kind] ?? 7500);
    const combined = reaction && old?.tone === 'heart' && old.kind !== kind && old.until > now && old.seatId === seatId;
    active.set(key, { avatar, text: combined ? old.single + ' ' + text : text, single: text, kind, tone, until, seatId, speaker: old?.speaker });
    return true;
  }

  function update(figures, now) {
    for (const [key, item] of active) {
      const { avatar } = item;
      const prev = item.speaker;
      if (item.until <= now) {
        if (prev?.notice?.avatar === avatar && prev.notice.seatId === item.seatId) prev.notice = null;
        active.delete(key);
        continue;
      }
      const eligible = f => f.character === avatar && f.root.visible && !f.battling && !f.lids.visible && !f.anger.visible;
      let next;
      for (const [id, f] of figures) {
        if (item.seatId != null && id !== item.seatId) continue;
        if (item.seatId == null && active.has(avatar + ':' + id)) continue;
        if (!eligible(f)) continue;
        next ??= f;
        if (f === prev) { next = f; break; }
      }
      if (next !== prev && prev?.notice?.avatar === avatar && prev.notice.seatId === item.seatId) prev.notice = null;
      if (next) next.notice = item;
      item.speaker = next;
    }
  }
  return { receive, update };
}
