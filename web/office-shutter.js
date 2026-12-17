// 画面の中でだけ表示する写真。撮影時のWebGL描画やサーバーへの通知に含めない。
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
export function clearPrint(member) {
  if (!member?.print) return;
  clearTimeout(member.print.timer);
  member.print.element.remove();
  member.print = null;
}

export function showPrint(member, url, label) {
  clearPrint(member);
  if (!url || !member.root.visible || member.battling || !member.speech.parentElement) return;
  const element = document.createElement('div');
  element.className = 'ig-print';
  element.setAttribute('aria-hidden', 'true');
  const img = document.createElement('img');
  img.src = url;
  img.alt = '';
  const state = document.createElement('b');
  state.textContent = label;
  element.append(img, state);
  member.speech.parentElement.append(element);
  member.print = { element, timer: setTimeout(() => clearPrint(member), 3100) };
}

export function beginShot(member) {
  member.remoteShot = null;
  member.shotStart = performance.now();
  return member.shotStart;
}

// フラッシュの瞬間の視線で1枚だけ撮る。進行中に別の依頼に切り替わったら送らない。
export async function photograph(member, capture) {
  const start = beginShot(member);
  await wait(1200);
  if (member.shotStart !== start || document.hidden) throw new Error('撮影を中止しました');
  return capture(member);
}

// 常駐PCからの通知は、手動撮影と独立した演出だけに使う。撮影・投稿の再実行はしない。
// CAPTURING だけなら構えるところまで。PHOTO を受けたら一度だけ光らせ、手元で写真を確認する。
export function receiveShot(member, kind, ageMs, now = performance.now()) {
  if (member.remoteShot?.preview) member.remoteShot = null;
  if (kind !== 'CAPTURING' && kind !== 'PHOTO') return;
  if (Math.abs(ageMs) >= 30000 || now - member.shotStart < 5000) return;
  const shot = member.remoteShot;
  const expires = now + 30000 - Math.max(0, ageMs);
  if (kind === 'PHOTO' && shot && now < shot.expires) {
    if (shot.ready) return;
    shot.ready = true;
    shot.expires = expires;
    return;
  }
  member.remoteShot = { ready: kind === 'PHOTO', expires };
}

export function updateShot(member, now, pose) {
  const blocked = !member.root.visible || member.battling || member.anger.visible || member.lids.visible;
  if (blocked) {
    member.shotStart = undefined;
    clearPrint(member);
  }
  const elapsed = (now - member.shotStart) / 1000;
  member.shotTime = elapsed >= 0 && elapsed <= 2.4 ? elapsed : null;
  const shot = member.remoteShot;
  if (!shot) return;
  if (now >= shot.expires) { member.remoteShot = null; return; }
  // 外出・昼寝・喧嘩中に届いても、短時間なら本人の復帰を待つ。別の席には移さない。
  if (blocked || pose?.kaiju || ['nap', 'play'].includes(pose?.activity) ||
      member.consulting || member.tourLine || member.taskLine) {
    if (shot.flash != null && now >= shot.start + shot.flash * 1000) member.remoteShot = null;
    else shot.start = shot.flash = shot.line = undefined;
    return;
  }
  shot.start ??= now;
  const t = (now - shot.start) / 1000;
  // 開始通知が届かなかった場合も、構えてから撮るところを見せる。
  if (shot.ready) shot.flash ??= Math.max(4, t + 1.2);
  shot.end = Math.min((shot.expires - shot.start) / 1000, (shot.flash ?? Infinity) + 8);
  if (t >= shot.end) { member.remoteShot = null; return; }
  member.shotTime = t;
  const offset = t - (shot.flash ?? Infinity);
  shot.line = offset < -1.2 ? 'オフィスを撮影中' : offset < 0 ? 'はい、チーズ！'
    : offset < 2 ? 'カシャッ！' : '撮れた写真を確認中';
  if (shot.preview) shot.line = '見本 ｜ ' + shot.line;
  // 兼任なら手元の写真を確認しつつ次の仕事の進捗も伝える。反応・エラーはすぐに表示。
  const notice = member.notice;
  if (notice && notice.kind !== 'CAPTURING' && notice.kind !== 'PHOTO' &&
      (notice.tone !== 'work' || offset >= 2)) shot.line = notice.text;
}
