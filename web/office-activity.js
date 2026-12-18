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
  REEL_SCRIPT: 'リールの企画・台本を作成中',
  REEL_PLANNED: 'リールの企画ができました！',
  REEL_SCRIPTED: 'リールの台本ができました！',
  REEL_CREATING: 'リール作成中',
  REEL_CREATED: 'リールの映像ができました！',
  REEL_EDITING: 'リールを編集中',
  REEL_EDITED: 'リールの編集が完了！',
  REEL_PUBLISHING: 'リールを投稿中',
  REEL_PUBLISHED: 'リールを公開しました！',
  REEL_ANALYZING: 'リールの反応を分析中',
  REEL_ANALYZED: 'リールの分析が完了！',
  REEL_FAILED: 'リールの処理に失敗しました',
  REEL_STOPPED: 'リールの作業を中止しました',
  ANALYZING: '投稿の反応を分析中',
  MEASURED: '反応を集計しました！',
  PHOTO_REPORTED: '写真の集計結果を報告しました！',
  REEL_REPORTED: 'リールの分析結果を報告しました！',
};

// EventBus の接続時の再送期限と合わせる。工程が進めば、待たずに次の分身に交代する。
const reelMs = {
  REEL_SCRIPT: 300000, REEL_CREATING: 300000, REEL_EDITING: 300000, REEL_PUBLISHING: 480000, REEL_ANALYZING: 300000,
};
const postStage = { CAPTURING: 1, CHECKING: 2, WRITING: 3, CODEX_ANALYZING: 3, PREPARING: 4, PUBLISHING: 5 };
export const isWarning = kind => ['FAILED', 'UNKNOWN', 'REEL_FAILED', 'REEL_STOPPED'].includes(kind);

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
  // 写真投稿・定時計測は別のまま。リールは同時に1本、1工程に1人だけを割り当てる。
  let reel, reelAt = 0;
  function clearReel() {
    if (reel && reel.speaker?.notice === reel) reel.speaker.notice = null;
    reel = null;
  }
  function reelFor(member, now) {
    return reel?.ongoing && reel.until > now && member.deskId === reel.seatId &&
      member.character === reel.avatar && !(member.since > reel.at) ? reel : null;
  }
  function receive(event, now) {
    if (!event || typeof event.id !== 'string' || !event.id ||
        !Number.isSafeInteger(event.at) || event.at - now > 90000) return;
    const { id, avatar, kind, delta, at, seatId } = event;
    if (seatId != null && (!Number.isSafeInteger(seatId) ||
        !((seatId >= 1 && seatId <= 24) || (seatId >= 101 && seatId <= 124)))) return;
    const actor = actors.find(a => a.id === avatar);
    const text = messageFor(kind, delta);
    if (!actor || !text) return;
    const film = kind.startsWith('REEL_');
    const duration = reelMs[kind];
    if (now - at > (duration ?? 90000)) return;
    if (film && (seatId == null || at < reelAt || event.partnerSeatId != null ||
        event.partnerAvatar != null || event.analysisStartedAt != null)) return;
    // 再接続時、継続中なら同一IDの表示を復元する。活動ログは重複させない。
    const replay = seen.has(id);
    if (replay && !(duration && !reel && reelAt === at)) return;
    const key = avatar + ':' + (seatId ?? '');
    if (!film && at < (lastAt.get(key) ?? 0)) return;
    seen.add(id);
    if (seen.size > 100) seen.delete(seen.values().next().value);
    const reaction = kind === 'LIKES' || kind === 'FOLLOWERS';
    const tone = reaction ? 'heart' : isWarning(kind) ? 'warn' : 'work';
    if (!replay) log({ actor, text, tone, at, kind, seatId });
    if (film || (kind === 'UNKNOWN' && reel?.kind === 'REEL_PUBLISHING' && at >= reel.at &&
        seatId === reel.seatId && avatar === reel.avatar)) {
      clearReel();
      reelAt = at;
      reel = { avatar, seatId, at, text, tone, kind, film: true, ongoing: !!duration, until: at + (duration ?? 9000) };
      return true;
    }
    lastAt.set(key, at);
    // 投稿の引き継ぎで前工程の吹き出しと紙を片付ける。原稿の完了通知が抜けても次の工程で追いつく。
    const stage = ['PUBLISHED', 'FAILED', 'UNKNOWN'].includes(kind) ? Infinity : postStage[kind];
    if (stage) {
      for (const item of active.values()) {
        if (item.at <= at && postStage[item.kind] < stage) item.until = now;
      }
    }
    const old = active.get(key);
    // 集計結果の直後に「集計完了」が来ても増加数を読めるようにする。
    if (kind === 'MEASURED' && old?.tone === 'heart' && old.until > now) return true;
    const keep = { CAPTURING: 30000, WRITING: 185000, CODEX_ANALYZING: 185000, PREPARING: 30000, PUBLISHING: 14000, ANALYZING: 30000 };
    const until = at + (keep[kind] ?? 7500);
    const combined = reaction && old?.tone === 'heart' && old.kind !== kind && old.until > now && old.seatId === seatId;
    active.set(key, { avatar, at, text: combined ? old.single + ' ' + text : text, single: text, kind, tone, until, seatId, speaker: old?.speaker });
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
      const eligible = f => !f.crowned && f.character === avatar && !(f.since > item.at) &&
        f.root.visible && !f.battling && !f.lids.visible && !f.anger.visible;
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
    if (!reel) return;
    if (reel.until <= now) return clearReel();
    const f = figures.get(reel.seatId);
    const next = f?.character === reel.avatar && !(f.since > reel.at) && f.root.visible &&
      !f.battling && !f.lids.visible && !f.anger.visible ? f : null;
    if (next !== reel.speaker && reel.speaker?.notice === reel) reel.speaker.notice = null;
    if (next) next.notice = reel;
    reel.speaker = next;
  }
  return { receive, update, reelFor, clearReel };
}
