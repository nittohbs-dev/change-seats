import { TURN_MS, hash32 } from './office-nav.js';

// 出勤者のいる間の演出。実際の撮影、原稿作成や計測の通知とは別に扱う。
// 1分の担当時間を4つに分け、短いセリフの間も手元の作業と書類の整理を続ける。
const tasks = [
  ['次の一枚、どこで撮ろう？', '窓際の光もいいな', '構図をメモしよう', '撮影候補をまとめよう'],
  ['写真の見どころを探そう', '一番伝えたいことは…', '書き出しは短くしよう', '声に出して読み直そう'],
  ['紹介したい場所を整理中', '休憩室も候補に入れよう', '写真の順番を考えよう', '付箋で分けておこう'],
  ['次のテーマを考えよう', '働く机を紹介しようかな', '読んだ人に何を聞こう？', '企画メモを整理中'],
  ['写真と文章を見比べよう', '写り込みも気をつけよう', '誤字がないか見直そう', 'メモをまとめておこう'],
];

function free(f) {
  return f && !f.consulting && !f.battling && !f.notice && !f.taskLine && !f.tourLine &&
    f.shotTime == null && !f.print && f.paperLevel == null;
}

export function createRoutine(figures, discussion) {
  let turn, team, order = [], roster, start, tried;
  // 通常の散歩と同じ時間単位で当番を決める。ターン途中の出勤者は既存の経路を変えない。
  function prepare(list, now, battle, canMeet) {
    const next = Math.floor(now / TURN_MS);
    if (next !== turn || team !== list) {
      if (next !== turn) tried = false;
      team = list;
      turn = next;
      start = turn * TURN_MS;
      order = list.filter(p => figures.has(p.id)).sort((a, b) =>
        (a.since > start) - (b.since > start) || hash32(turn, a.id, 83) - hash32(turn, b.id, 83) || a.id - b.id);
      // 1人のときも時々見回りに出られるよう、3ターンに1度は通常の移動を優先する。
      const desk = order.length === 1 && turn % 3 === 2 ? null : order[0]?.id;
      roster = desk == null ? list : list.map(p =>
        p.id === desk && p.since <= start ? { id: p.id, since: start + TURN_MS } : p);
    }
    if (battle || !order.length) return list;
    if (!tried) {
      tried = true;
      // 4分ごと。対面相談に出る2人以外は通常通り。途中参加なら次の機会を待つ。
      if (turn % 4 === 0 && canMeet && !discussion.active() && now - start < 2000) {
        const pair = order.slice(order.length > 2 ? 1 : 0).filter(p => p.since <= start && free(figures.get(p.id))).slice(0, 2);
        if (pair.length === 2) discussion.startRoutine(pair.map(p => p.id), Math.floor(turn / 4) % 3, start);
      }
    }
    // 戦闘用の名簿はそのまま。通常の散歩の割当から当番だけを外す。
    return roster;
  }

  function apply(poses, now, battle) {
    let active = 0;
    const max = Math.min(3, Math.ceil(order.length / 5));
    for (const { id } of order) {
      const f = figures.get(id);
      if (!f) continue;
      const pose = poses.get(id);
      if (battle || active >= max || !free(f) || pose?.state !== 'sit' || pose.hidden || pose.angry || pose.kaiju) {
        f.routine = null;
        continue;
      }
      const elapsed = (now - start + active * 5000) % TURN_MS;
      const step = Math.floor(elapsed / 15000);
      const time = elapsed % 15000;
      const work = f.routine ??= {};
      const lines = tasks[hash32(turn, id, 37) % tasks.length];
      work.line = time < 3600 ? lines[step] : '';
      work.papers = 0.15 + 0.64 * Math.min(1, elapsed / 42500, (TURN_MS - elapsed) / 14500);
      // 読み合わせの時にキーボードから手を離して資料に体を向ける。
      work.read = Math.max(0, Math.min(1, (time - 8300) / 850, (13200 - time) / 850));
      active++;
    }
  }
  return { prepare, apply };
}
