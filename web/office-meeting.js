// 投稿の分析や普段の相談で使う、絶対時刻から再現できる往復の予定。
// 通路では通常の散歩と同じ障害物判定を使い、椅子やソファへの着席は visitPose に任せる。
import { TELECUBES } from './office-nav.js';

const TALK = 9;     // 2人とも着席してからの相談時間（秒）
const GAP = 1.2;    // 同じ入口を出入りする時の間隔
const dist = (a, b) => Math.sqrt((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2);

function destination(room, tv, desk, solo) {
  if (desk) {
    // L字デスクの東側。ペアのときは互いの進路を空けて斜めに並ぶ。
    const x = desk.x + 9.7, y = desk.y;
    const entries = solo ? [[x + 1, y]] : [[x + 4, y - 3], [x, y + 3]];
    return { activity: 'report', edge: 0.6, entries, center: desk, seats: [] };
  }
  // 座面と天板は office.glb での実測値。center は2人の手元の中間。
  // 普段は8脚の背後に通れる隙間がない。テレビの前で分析する時は
  // 空席を机の下に寄せて通路を作り、椅子の横で立ち止まってから座る。
  if (tv) return room === 0 ? {
    activity: 'meeting', edge: 1.1,
    entries: [[16.25, 36.75], [16.25, 21.25]], seats: [[-5.8, 36.9, 2.58], [-5.8, 21.2, 2.58]],
    aisles: [
      [[15.8, 38.9], [14.4, 39.15], [-1.65, 39.15], [-1.95, 38.85], [-1.95, 36.9]],
      [[15.8, 19.85], [14.4, 19.55], [-1.65, 19.55], [-1.95, 19.85], [-1.95, 21.2]],
    ],
    center: { x: -5.2, y: 29, height: 4.21 },
  } : null;
  if (room === 0) return {
    activity: 'meeting', edge: 1.1,
    entries: [[16.25, 36.75], [16.25, 21.25]], seats: [[11.8, 37, 2.58], [11.8, 21.2, 2.58]],
    center: { x: 11.8, y: 29, height: 4.21 },
  };
  const cube = TELECUBES.find(c => c.id === room);
  if (!cube) return null;
  return {
    activity: 'telecube', edge: 2.5,
    entries: [cube.entry, cube.entry], seats: cube.seats,
    center: { x: 31.5, y: room === 1 ? 12.4 : -0.5, height: 4.28 },
  };
}

// A* の折れ線は依頼が来た時にだけ計算。戻る時は距離を逆順にたどる。
function path(nav, from, start, door, aisle = []) {
  const leg = start && nav.route(start, door);
  if (!leg) return null;
  const pts = [from], cum = [0];
  for (const point of [...leg, ...aisle]) {
    const d = dist(pts.at(-1), point);
    if (d < 1e-6) continue;
    pts.push(point);
    cum.push(cum.at(-1) + d);
  }
  return { pts, cum, len: cum.at(-1) };
}

function plan(nav, id, initial, dest, index) {
  const seat = nav.seats.get(id), stand = nav.stands.get(id);
  if (!seat || !stand) return null;
  const door = nav.findFree(...dest.entries[index]);
  if (!door || dist(door, dest.entries[index]) > 0.5) return null;
  const home = [seat.x, seat.y];
  const sit = { x: seat.x, y: seat.y, yaw: seat.rot, state: 'sit', t: 0, phase: 0 };
  const origin = initial?.get(id) ?? sit;
  const from = [origin.x, origin.y];
  const aisle = dest.aisles?.[index];
  const back = path(nav, home, stand, door, aisle);
  if (!back) return null;

  // 散歩の途中ならその場所から出発。席を離れる途中だけは、壁を跨がず元の出口を経由する。
  const onSeat = dist(from, stand) + dist(from, home) <= dist(stand, home) + 0.01;
  const outward = origin.state === 'sit' ? back :
    path(nav, from, onSeat ? stand : nav.findFree(...from), door, aisle);
  if (!outward) return null;
  let rise = 0;
  if (origin.state === 'sit') rise = 1;
  else if (origin.state === 'standup' || origin.state === 'sitdown') rise = 1 - origin.t;
  else if (origin.state === 'visit') {
    // 別室の椅子・ソファからは通常の退室動作で通路へ。外出中は入口から戻ってくる。
    const edge = origin.activity === 'telecube' ? 2.5 : origin.activity === 'nap' ? 2.2 : 1.1;
    rise = Math.max(0, Math.min(edge, origin.t, origin.duration - origin.t));
  }
  const yaw = dest.activity === 'report' ? Math.atan2(dest.center.x - door[0], door[1] - dest.center.y)
    : index ? Math.PI : 0;
  return { id, sit, origin, rise, outward, back, door: back.pts.at(-1), seat: dest.seats[index], yaw };
}

function walking(nav, route, progress, returning) {
  const d = route.len * progress;
  const at = nav.at(route, returning ? route.len - d : d);
  const steps = Math.max(1, Math.round(route.len / nav.stride));
  return { ...at, yaw: at.yaw + (returning ? Math.PI : 0), state: 'walk', t: 0,
    phase: progress * steps * Math.PI };
}

/**
 * room 0=会議室、1=入口側のテレキューブ、2=窓側のテレキューブ。
 * initial に開始時の nav.poses() を渡せる。経路が作れない時は null。
 * arrive ～ leave が着席中。duration 以降は次の通常ターンまで自席に留まれる。
 */
export function createMeeting(nav, firstId, secondId, k = nav.upm, room = 0, initial, tv = false, desk = null) {
  const dest = destination(room, tv, desk, secondId == null);
  if (!dest || !nav.layout.anchors?.conference || firstId === secondId || !(k > 0)) return null;
  const plans = (tv || desk) && secondId == null ? [plan(nav, firstId, initial, dest, 0)] :
    [plan(nav, firstId, initial, dest, 0), plan(nav, secondId, initial, dest, 1)];
  if (plans.some(p => !p)) return null;

  // 遠い席の人は少し早足にし、近い人が入口で待ち続けないよう出発もずらす。
  const budget = (tv ? 16 : 11.5) - dest.edge - GAP;
  const speed = Math.max(1.6 * k, ...plans.map(p => p.outward.len / (budget - p.rise)),
    ...plans.map(p => p.back.len / (budget - 1)));
  // 会議室の入口から奥側の椅子までは手前の椅子より約10単位遠い。
  // 椅子への到着時刻を揃えず、2人が共通の通路を通る時刻に間隔を設ける。
  for (const [i, p] of plans.entries()) {
    p.extra = i && room === 0 && !desk ? 10 / speed : 0;
    p.gate = p.rise + p.outward.len / speed - p.extra;
  }
  const [first, last] = [...plans].sort((a, b) => a.gate - b.gate);
  if (last) {
    last.gate = Math.max(last.gate, first.gate + GAP);
    if (first.origin.state === 'sit') first.gate = Math.max(first.gate, last.gate - 2);
  }
  for (const p of plans) p.enter = p.gate + p.extra;
  const arrive = Math.max(...plans.map(p => p.enter)) + dest.edge, leave = arrive + (tv ? 24 : desk ? 15 : TALK);
  // 帰りは入口から自席までが遠い人を先に通す。
  const [far, near] = [...plans].sort((a, b) => b.back.len / speed - b.extra - (a.back.len / speed - a.extra));
  far.exit = leave + dest.edge;
  if (near) near.exit = far.exit + Math.max(0, GAP + far.extra - near.extra);
  for (const p of plans) {
    p.start = p.enter - p.outward.len / speed;
    p.home = p.exit + p.back.len / speed;
  }
  const duration = Math.max(...plans.map(p => p.home)) + 1;

  function pose(id, elapsed, normal) {
    const p = plans.find(person => person.id === id);
    if (!p) {
      if (desk) return normal;
      // 通常の打ち合わせに来た人が同じ椅子に座らないよう隣の空席へ案内する。
      if (tv && normal?.activity === 'meeting' && normal.seat) {
        // 見学に来た人は手前の椅子を動かせるように、立ったまま画面を見る。
        return { ...normal, seat: null, yaw: -Math.PI / 2 };
      }
      if (room === 0 && normal?.activity === 'meeting' && normal.seat?.[0] === dest.seats[0][0]) {
        return { ...normal, seat: [6.2, normal.seat[1], normal.seat[2]] };
      }
      return normal;
    }
    if (elapsed <= 0) return p.origin;
    if (elapsed < p.start) {
      const left = p.start - elapsed;
      if (left >= p.rise) return p.origin;
      if (p.origin.state === 'visit') return { ...p.origin, t: p.origin.duration - left };
      return { ...p.sit, state: 'standup', t: 1 - left };
    }
    const side = id === firstId ? -1 : 1;
    const edge = Math.min(elapsed - p.enter, p.exit - elapsed);
    if (elapsed < p.enter || (elapsed >= p.exit && elapsed < p.home)) {
      const walk = elapsed < p.enter ? walking(nav, p.outward, (elapsed - p.start) / (p.enter - p.start), false) :
        walking(nav, p.back, (elapsed - p.exit) / (p.home - p.exit), true);
      if (tv && edge > -4) {
        walk.tvSide = side;
        walk.aisle = Math.min(1, edge + 4);
      }
      return walk;
    }
    if (elapsed < p.exit) {
      const visiting = { x: p.door[0], y: p.door[1], yaw: p.yaw, state: 'visit', activity: dest.activity,
        seat: p.seat, phase: 0, t: elapsed - p.enter, duration: p.exit - p.enter };
      if (tv) {
        visiting.tvSide = side;
        visiting.aisle = Math.min(1, Math.max(0, (dest.edge - edge) / 0.85));
        visiting.tvTime = elapsed - arrive;
        visiting.tvSolo = plans.length === 1;
      }
      return visiting;
    }
    if (elapsed < p.home + 1) return { ...p.sit, state: 'sitdown', t: 1 - (elapsed - p.home) };
    return p.sit;
  }

  return { duration, arrive, leave, center: dest.center, pose };
}
