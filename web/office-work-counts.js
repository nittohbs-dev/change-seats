// 当日分は席替えを含めてサーバーで集計する。SSE の再送があっても画面側では加算しない。
const completed = new Set(['PHOTO', 'CODEX_DONE', 'PUBLISHED', 'MEASURED', 'REEL_PUBLISHED', 'REEL_ANALYZED']);
// 次の担当への引き継ぎでは、前の担当の完了件数と履歴が変わる。
export const reelHandoff = kind => ['REEL_CREATING', 'REEL_EDITING', 'REEL_PUBLISHING'].includes(kind);
const jst = 9 * 60 * 60 * 1000;
const dateKey = time => new Date(time + jst).toISOString().slice(0, 10);

export function drinkCount(tasks) {
  return Number.isSafeInteger(tasks) && tasks > 0 ? Math.floor(tasks / 3) : 0;
}

export function applyWorkCounts(figures, data, now) {
  if (data?.day !== dateKey(now) || !Array.isArray(data.counts)) return false;
  const rows = new Map(data.counts.map(row => [row.seatId, row]));
  for (const [id, f] of figures) {
    const row = rows.get(id);
    f.completedToday = row && row.avatar === f.character && row.since === f.since &&
      Number.isSafeInteger(row.completed) && row.completed >= 0 ? row.completed : 0;
  }
  return true;
}

export function watchWorkCounts(figures, fetchCounts, now, repaint) {
  if (!fetchCounts) return null;
  let day, midnight, timer, request, nextCheck = 0;

  async function refresh() {
    if (!figures.size || document.hidden) return;
    request?.abort();
    const controller = request = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);
    try {
      const data = await fetchCounts(controller.signal);
      if (controller.signal.aborted || !applyWorkCounts(figures, data, now())) return;
      nextCheck = now() + 300000;
      repaint();
    } catch {
      // 同じ日の表示は残し、次の座席情報の更新時に再試行する。
      if (request === controller) nextCheck = 0;
    } finally {
      clearTimeout(timeout);
      if (request === controller) request = null;
    }
  }

  function notify(event) {
    if (event && !completed.has(event.kind) && !reelHandoff(event.kind)) return;
    nextCheck = 0;
    clearTimeout(timer);
    timer = setTimeout(refresh, 200);
  }

  // 既存の座席同期に合わせて出入りと日付を確認。通常は全員分をまとめて5分に1回。
  function sync() {
    const time = now();
    const today = dateKey(time);
    if (day !== today) {
      day = today;
      for (const f of figures.values()) f.completedToday = undefined;
      clearTimeout(midnight);
      midnight = setTimeout(sync, 86400000 - (time + jst) % 86400000);
    }
    repaint();
    if (!figures.size) return;
    if ([...figures.values()].some(f => f.completedToday == null) || time >= nextCheck) notify();
  }
  return { sync, notify };
}
