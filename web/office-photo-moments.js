import { FIGHT_PHASES, TURN_MS, hash32 } from './office-nav.js';
import { createRoutine } from './office-routine.js';

// 画面と同じ予定表にある押し合いと、尻もちをつく直前。1秒未満の場面は等間隔の抽出だけでは逃しやすい。
const grip = FIGHT_PHASES.grip + 1.1;
const stumble = FIGHT_PHASES.throw + 0.65 * (FIGHT_PHASES.down - FIGHT_PHASES.throw);

function group(others, distance) {
  for (const [id, a] of others) {
    if (a.state !== 'walk' && a.state !== 'idle') continue;
    for (const [other, b] of others) {
      if (id === other || b.state === 'visit') continue;
      const d = Math.hypot(b.x - a.x, b.y - a.y);
      if (d > distance * 0.6 && d < distance * 2.8) return [Math.min(id, other), Math.max(id, other)];
    }
  }
}

/** 同じ名簿を観測した期間だけを再生。人物や出来事は追加せず、最後に現在の自席からの撮影も試せるようにする。 */
export function photoMoments(nav, seatedList, { seatId, fromMs, nowMs }) {
  const list = seatedList.map(({ id, since }) => ({ id, since: since ?? 0 })).sort((a, b) => a.id - b.id);
  const seats = new Map(list.map(p => [p.id, p]));
  if (!seats.has(seatId) || !Number.isSafeInteger(nowMs)) return [];
  const desk = { at: nowMs, poses: nav.sitting(list), kind: 'desk', pair: [] };
  if (list.length < 2 || !Number.isSafeInteger(fromMs) || fromMs >= nowMs) return [desk];

  // デスク当番の除外を通常の画面と共通にする。会議は実際の開始を確認できないため、そのターン全体を使わない。
  const routine = createRoutine(seats, null);
  const since = Math.max(fromMs, nowMs - 3600000, ...list.map(p => p.since));
  const seed = hash32(Math.floor(nowMs / TURN_MS), seatId, ...seats.keys());
  const pushing = new Map(), falling = new Map(), visits = new Map(), groups = new Map();
  function keep(bucket, key, moment, priority = 0) {
    const rank = priority * 0x100000000 + hash32(seed, moment.at, ...moment.pair);
    if (!bucket.has(key) || bucket.get(key).rank < rank) bucket.set(key, { rank, moment });
  }

  // 観測開始前に決まったルートは復元しない。計算は最大60ターンで、毎フレームの再生は不要。
  for (let turn = Math.ceil(since / TURN_MS); turn * TURN_MS <= nowMs; turn++) {
    if (turn % 4 === 0) continue;
    const start = turn * TURN_MS;
    const roster = routine.prepare(list, start, false, false);
    const participants = roster.filter(p => p.since <= start).map(p => p.id);
    const plans = nav.timeline(turn, participants);
    const atPose = at => {
      const poses = nav.poses(at, roster);
      const actor = poses.get(seatId);
      if (actor && !actor.hidden && !actor.angry && actor.state !== 'fight' && actor.activity !== 'nap') return poses;
    };
    for (const { seatId: id, fight } of plans) {
      if (fight?.role !== 'win' || id === seatId || fight.partner === seatId) continue;
      const pair = [id, fight.partner];
      for (const phase of [grip, stumble]) {
        const at = start + Math.round((fight.t0 + phase) * 1000);
        if (at > nowMs) continue;
        const poses = atPose(at);
        if (poses?.get(id)?.partner !== fight.partner || poses.get(fight.partner)?.partner !== id) continue;
        keep(phase === grip ? pushing : falling, pair.join('-'), { at, poses, kind: 'fight', pair });
      }
    }

    // 滞在中の動作と、通路のすれ違いを約3秒ごとに調べる。時刻と席で毎回少しずつ標本をずらす。
    for (let at = start + hash32(seed, turn) % 3000; at < start + TURN_MS && at <= nowMs; at += 3000) {
      const poses = atPose(at);
      if (!poses) continue;
      const others = [...poses].filter(([id, p]) => id !== seatId && !p.hidden && !p.angry);
      if (others.some(([, p]) => p.state === 'fight')) continue;
      for (const [, p] of others) {
        if (p.state !== 'visit' || Math.min(p.t, p.duration - p.t) < 2.5) continue;
        const lounge = p.activity === 'nap' || p.activity === 'play';
        keep(visits, p.activity, { at, poses, kind: 'visit', pair: [] }, lounge ? 1 : 0);
      }
      const near = group(others, nav.upm);
      if (near) keep(groups, near.join('-'), { at, poses, kind: 'group', pair: [] });
    }
  }
  const best = (bucket, n) => [...bucket.values()].sort((a, b) => b.rank - a.rank).slice(0, n).map(row => row.moment);
  // 押し合いと転ぶ直前、別室とフロアを交互に。構図が合わない場合にも異なる候補を残す。
  const result = [], seen = new Set();
  function alternate(a, b, n, swap) {
    const left = best(swap ? b : a, n), right = best(swap ? a : b, n);
    const limit = result.length + n;
    while ((left.length || right.length) && result.length < limit) {
      for (const m of [left.shift(), right.shift()]) {
        if (!m || seen.has(m.at) || result.length >= limit) continue;
        result.push(m);
        seen.add(m.at);
      }
    }
  }
  alternate(pushing, falling, 4, seed & 2);
  alternate(visits, groups, 7, seed & 1);
  return [...result, desk];
}
