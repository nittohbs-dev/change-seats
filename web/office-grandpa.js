// おじいちゃんの来訪。時刻は分身と同じサーバー時刻。再読込や別室からの復帰で最初に戻さない。
import { hash32, KAIJU, teamWins } from './office-nav.js';

const SLOT = 30 * 60 * 1000;
const PRELOAD_S = 25;
export const MURMUR_S = 7;
const SPEED = 0.43;  // m/s。普段の分身は 1.4 m/s
const RAMP = 0.85;   // 立ち止まる前後に小さく減速・加速
const PAUSE = 2.6;
const smooth = x => { x = Math.max(0, Math.min(1, x)); return x * x * (3 - 2 * x); };

// 各30分枠の中央15分から抽選。隣り合う枠でも15分以上空ける。
export function grandpaStart(now) {
  const slot = Math.floor(now / SLOT);
  return slot * SLOT + SLOT / 4 + hash32(slot, 167) % (SLOT / 2);
}

// 曲がり角の手前と先を二次ベジェ曲線でつなぎ、実際に通る全区間を家具に照らして検査する。
function smoothPath(points) {
  const pts = [points[0]], cum = [0];
  function add(p) {
    const [x, y] = pts.at(-1);
    cum.push(cum.at(-1) + Math.hypot(p[0] - x, p[1] - y));
    pts.push(p);
  }
  for (let i = 1; i < points.length - 1; i++) {
    const [x, y] = points[i];
    const cut = ([a, b]) => {
      const f = Math.min(0.4, 2.4 / Math.hypot(a - x, b - y));
      return [(a - x) * f, (b - y) * f];
    };
    const [ax, ay] = cut(points[i - 1]), [bx, by] = cut(points[i + 1]);
    for (let j = 0; j <= 6; j++) {
      const a = (1 - j / 6) ** 2, b = (j / 6) ** 2;
      add([x + a * ax + b * bx, y + a * ay + b * by]);
    }
  }
  add(points.at(-1));
  return { pts, cum, len: cum.at(-1) };
}

export function grandpaRoute(nav) {
  const outside = nav.routes.find(r => r.activity === 'outside');
  if (!outside) return null;
  const [lobby, entry] = outside.points;
  // 東ロビー → 机 A・B・C → 西の事務机 → コピー機 → ラウンジ → 同じ入口。
  const door = [23.75, 21.75], corner = [27.25, 23.25];
  const east = [10.25, -0.75], west = [-29.25, -0.75], lounge = [9.25, 3.25];
  const paths = [
    [entry, lobby, corner, door, [23.75, 16.75], [21.25, 12.75], [21.25, -0.75], east],
    [east, west],
    [west, [-38.75, -0.75], [-40.25, 7.75], [-31.25, 9.25], [-10.75, 9.25], [-2.75, 3.25], lounge],
    [lounge, [18.75, 3.25], [21.25, 6.25], [21.25, 12.75], [23.75, 16.75], door, corner, lobby, entry],
  ].map(smoothPath);
  const speed = nav.upm * SPEED;
  let duration = 0;
  for (const path of paths) {
    if (path.pts.some((p, i) => i && !nav.lineClear(path.pts[i - 1], p, 1.5))) return null;
    path.seconds = path.len / speed + RAMP;
    duration += path.seconds;
  }
  return { entry, paths, speed, duration: duration + PAUSE * (paths.length - 1) };
}

export function grandpaPose(nav, route, seconds) {
  if (seconds < 0 || seconds >= route.duration) return null;
  let t = seconds, distance = 0;
  for (const path of route.paths) {
    if (t >= path.seconds + PAUSE) {
      distance += path.len;
      t -= path.seconds + PAUSE;
      continue;
    }
    // 等速区間に加減速の三角形を足した距離。休憩中も歩行周期をリセットしない。
    const edge = Math.max(0, Math.min(t, path.seconds - t));
    const ramp = Math.min(1, edge / RAMP);
    const d = edge >= RAMP ? (t - RAMP / 2) * route.speed
      : t < RAMP ? edge * ramp * route.speed / 2 : path.len - edge * ramp * route.speed / 2;
    const p = nav.at(path, d), a = nav.at(path, d - 1), b = nav.at(path, d + 1);
    const look = Math.sin(Math.PI * Math.max(0, t - path.seconds) / PAUSE) ** 2;
    // 停止した3か所では進行方向の左側に机やソファがある。
    const yaw = Math.atan2(b.x - a.x, a.y - b.y) + 0.66 * look;
    return { x: p.x, y: p.y, yaw, distance: distance + d, speed: route.speed * ramp,
      glance: 0.59 * look + 0.09 * Math.sin(seconds * 0.8), time: seconds,
      opacity: smooth(Math.min(seconds, route.duration - seconds) / 0.65) };
  }
}

// 予告の直前にだけ読み込み、失敗した回はざわめきごと見送る。次の来訪で再試行する。
export function createGrandpaVisit(nav, load) {
  let route, model, loading = false, attempted;
  // paused：ゾンビ襲来の間は来ない（来訪の途中なら、その回はそこで帰る）
  return function visit(now, figures, kaijuAt, paused = false) {
    if (model) model.root.visible = false;
    if (!figures.size || paused) return null;
    const start = grandpaStart(now), t = (now - start) / 1000;
    if (t < -PRELOAD_S) return null;
    if (route === undefined) route = grandpaRoute(nav);
    if (!route || t >= MURMUR_S + route.duration) return null;
    if (kaijuAt != null && kaijuAt <= now) {
      const end = teamWins(kaijuAt) ? KAIJU.END_S : KAIJU.IMPACT_S + KAIJU.RESTORE_S;
      if (kaijuAt + end * 1000 > start) return null;
    }
    if (t >= 0 && ![...figures.values()].some(f => f.since <= start)) return null;
    if (!model && !loading && attempted !== start) {
      attempted = start;
      loading = true;
      load().then(m => { model = m; })
        .catch(e => console.warn('おじいちゃんを読み込めなかったため、今回の来訪を見送ります。', e))
        .finally(() => { loading = false; });
    }
    if (!model || t < 0) return null;
    const pose = grandpaPose(nav, route, t - MURMUR_S);
    if (pose) {
      model.root.position.set(pose.x, 0, -pose.y);
      model.root.rotation.y = pose.yaw;
      model.pose(pose.distance, pose.speed, pose.time, pose.glance, pose.opacity);
      model.root.visible = true;
    }
    return { start, t, entry: route.entry, seats: nav.seats, pose };
  };
}

// すれ違う分身は少し横へ寄る。通常の経路や着席時刻には影響させない。
export function yieldToGrandpa(f, p, guest, nav, dt) {
  if (!guest || p?.state !== 'walk' || p.angry || p.kaiju || f.consulting) {
    f.yieldStep = null;
    return;
  }
  const dx = p.x - guest.x, dy = p.y - guest.y;
  const range = 1.35 * nav.upm;
  let x = 0, y = 0;
  const separation = Math.hypot(dx, dy);
  if (separation < range) {
    // 相対速度に垂直な方向に、二人の肩幅のうち不足する分だけ避ける。
    const vx = nav.speed * Math.sin(p.yaw) - guest.speed * Math.sin(guest.yaw);
    const vy = guest.speed * Math.cos(guest.yaw) - nav.speed * Math.cos(p.yaw);
    const length = Math.hypot(vx, vy) || 1;
    const side = (dx * vy - dy * vx) / length;
    const gap = 0.51 * nav.upm;
    // 真正面では小数の丸めで左右が反転しないよう、いったん避けた側を保つ。
    const bias = Math.abs(side) < 0.1
      ? (f.yieldStep ? f.yieldStep.x * vy - f.yieldStep.y * vx : 0) : side;
    const step = (bias < 0 ? -1 : 1) * Math.max(0, gap - Math.abs(side)) *
      smooth((range - separation) / (range - gap));
    x = step * vy / length;
    y = -step * vx / length;
  }
  // 曲がり角で急に横へ飛ばないよう、回避量をなじませる。狭い場所では壁の手前まで。
  const prev = f.yieldStep;
  if (prev) {
    const decay = Math.exp(-dt * 13);
    x += (prev.x - x) * decay;
    y += (prev.y - y) * decay;
  }
  while (Math.hypot(x, y) > 0.01) {
    if (nav.lineClear([p.x, p.y], [p.x + x, p.y + y])) {
      f.root.position.x += x;
      f.root.position.z -= y;
      f.yieldStep = { x, y };
      return;
    }
    x *= 0.5;
    y *= 0.5;
  }
  f.yieldStep = null;
}

const whispers = ['あれ、鈴の音…', 'ざわざわ…', 'ねえ、入口見て', 'もしかして…！'];

// 通常姿勢を作った後に、少しずつ時間をずらして入口を振り向く。仕事・撮影・会議中の人はそのまま。
export function grandpaReactions(visit, figures, poses, reduced) {
  if (!visit || visit.t >= MURMUR_S + 1.2) return null;
  const { start, t, entry: [x, y] } = visit;
  const lines = new Map();
  for (const [id, f] of figures) {
    const p = poses.get(id);
    if (!p || !['sit', 'idle', 'walk'].includes(p.state) || p.hidden || p.angry || p.kaiju || p.outing ||
        f.consulting || f.notice || f.taskLine || f.tourLine || f.remoteShot || f.shotTime != null || f.print) continue;
    if (t < MURMUR_S) lines.set(id, ''); // この間だけ普段の独り言を休む
    if (reduced || p.state === 'walk') continue;
    const delay = hash32(start, id, 173) % 3100 / 1000;
    const w = smooth((t - delay) / 0.65) * smooth((MURMUR_S + 1.2 - t) / 1.2);
    const angle = Math.atan2(x - p.x, p.y - y) - f.yaw;
    f.pelvis.rotation.y += w * Math.max(-0.52, Math.min(0.52, Math.atan2(Math.sin(angle), Math.cos(angle))));
    f.torso.rotation.x -= w * (0.095 + 0.035 * Math.sin(4.5 * (t - delay)));
  }
  if (!lines.size) return null;
  const order = [...lines.keys()].sort((a, b) => hash32(start, a, 179) - hash32(start, b, 179) || a - b);
  // 隣の席の吹き出しが重ならないよう、続けて話す人は離れた席から選ぶ。
  const seats = visit.seats ?? poses;
  for (let i = 1; i < Math.min(order.length, whispers.length); i++) {
    const previous = seats.get(order[i - 1]);
    const far = order.findIndex((id, j) => j >= i &&
      Math.hypot(seats.get(id).x - previous.x, seats.get(id).y - previous.y) > 21);
    if (far > i) [order[i], order[far]] = [order[far], order[i]];
  }
  // 前のひとことに次の声が少し重なる。1人でも、満席でも同時に2人まで。
  whispers.forEach((text, i) => {
    const age = t - i * 1.65;
    if (age >= 0 && age < 2.25) lines.set(order[i % order.length], text);
  });
  return lines;
}
