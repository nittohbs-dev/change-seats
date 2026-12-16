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

export function updateShot(member, now) {
  const elapsed = (now - member.shotStart) / 1000;
  member.shotTime = elapsed >= 0 && elapsed <= 2.4 ? elapsed : null;
  if (!member.root.visible || member.battling || member.anger.visible || member.lids.visible) {
    member.shotTime = member.shotStart = undefined;
    clearPrint(member);
  }
}
