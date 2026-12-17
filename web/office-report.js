// 完了を知らせた本人（写真では相棒も）だけが、王冠の人の机へ向かう。
// 開始通知だけ、模擬投稿、普段の相談からは報告を作らない。
const count = n => Number.isSafeInteger(n) && n >= 0;
const number = n => n.toLocaleString('ja-JP');

export function createDeskReports(figures) {
  const queue = [];
  let photo, lastPhoto = -Infinity, lastReel = -Infinity;
  function receive(event, now) {
    const { kind, seatId, avatar, partnerSeatId, partnerAvatar, delta } = event;
    const reel = kind === 'REEL_ANALYZED';
    const at = reel ? event.at : event.analysisStartedAt;
    if (!count(at) || Math.abs(now - at) > 900000) return;
    // 完了通知と増加通知が前後しても、同じ計測開始時刻・担当者の値だけを使う。
    if (!reel) {
      if (kind !== 'MEASURED' && kind !== 'LIKES' && kind !== 'FOLLOWERS') return;
      if (!photo || at > photo.at) photo = { at, seatId };
      if (photo.at !== at || photo.seatId !== seatId) return;
      if (kind !== 'MEASURED') {
        if (count(delta) && delta > 0) photo[kind === 'LIKES' ? 'likes' : 'followers'] = delta;
        return;
      }
    }
    if (at <= (reel ? lastReel : lastPhoto)) return;
    const recipient = [...figures].find(([, f]) => f.crowned);
    if (!recipient || recipient[1].since > (event.at ?? at)) return;
    const ids = partnerSeatId == null ? [seatId] : [seatId, partnerSeatId];
    const members = ids.map(id => figures.get(id));
    if (members.some((m, i) => !m || m.crowned || m.since > at ||
        m.character !== (i ? partnerAvatar : avatar))) return;
    const item = { at, reel, ids, members, recipient, changes: reel ? null : photo,
      ready: now + 2000, expires: now + 150000 };
    if (reel) lastReel = at;
    else lastPhoto = at;
    queue.push(item);
  }

  function dispatch(now, start) {
    while (queue.length) {
      const item = queue[0];
      const [id, person] = item.recipient;
      if (now > item.expires || figures.get(id) !== person ||
          item.ids.some((seat, i) => figures.get(seat) !== item.members[i])) {
        queue.shift();
        continue;
      }
      if (now >= item.ready) {
        if (start(item)) queue.shift();
        else item.ready = now + 500;
      }
      break;
    }
  }
  return { receive, dispatch, clear() { queue.length = 0; } };
}

// テレビの表示は閲覧者ごとに切り替わる。今回計測した同種の最新投稿を参照し、
// フォロワーの時刻は投稿の更新日時とは別に履歴で確認する。
export function reportLines(item, board) {
  const kind = item.reel ? 'REEL' : 'PHOTO', label = item.reel ? 'リール' : '写真';
  const { likes, followers } = item.changes ?? {};
  const recent = t => count(t) && Math.abs(t - item.at) <= 900000;
  const post = board?.posts?.find(p => p.kind === kind && recent(p.measuredAt));
  const lines = [label + 'の集計結果です！'];
  if (count(post?.likes)) lines.push('最新の' + label + 'は「いいね」' + number(post.likes) + '件です');
  else if (likes) lines.push('いいねが' + number(likes) + '件増えました！');
  else if (count(post?.views)) lines.push('閲覧数は' + number(post.views) + '回です');
  else lines.push('いいねの件数は未取得です');

  if (followers) lines.push('フォロワーが' + number(followers) + '人増えました！');
  else if (recent(board?.history?.at(-1)?.measuredAt) && count(board.followers)) {
    const change = board.followers - board.previousFollowers;
    if (!count(board.previousFollowers)) lines.push('フォロワーは' + number(board.followers) + '人です');
    else if (!change) lines.push('フォロワー数は前回と同じです');
    else lines.push('フォロワーが' + number(Math.abs(change)) + (change > 0 ? '人増えました！' : '人減りました'));
  } else if (count(post?.saved)) lines.push('保存は' + number(post.saved) + '件です');
  else if (count(post?.likes) && count(post?.views)) lines.push('閲覧数は' + number(post.views) + '回です');
  else lines.push('フォロワーの増減は未取得です');
  return lines;
}
