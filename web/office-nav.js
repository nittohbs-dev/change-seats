// 分身の動きの計算（Three.js に依存しない。ブラウザと Node の両方で動く）
//
// 考え方
// - 動きは「サーバーの時刻」と「誰がいつから座っているか」だけから計算する。全員が同じ式で計算するので、
//   端末が違っても同じ動きになる（サーバーは動きを管理しない）。
// - 時間を TURN_MS（60秒）の「ターン」に区切り、行き先の順番を変えながら各ルートに着席者を1人ずつ割り当てる。
//   1人は1ターンに1ルートだけ、1ルートは1ターンに1人だけ → 同じルートを同時に歩くことはない。
//   割り当てられなかった人は座ったまま。割り当ては「最大ハッシュ」方式なので、誰かが座る・帰っても他の人の割り当ては変わりにくい。
// - 道は、家具の床面の長方形（office-layout.json）を分身の半径ぶん広げて「通れない場所」にした碁盤の目の上で、
//   A* 探索して作る。通路だけを通るので、家具や壁を貫通しない。
//
// 座標は Blender の XY 平面（office-seats.json と同じ）。向き(yaw)は office-seats.json の rot と同じ定義。

export const TURN_MS = 60000;
// 東側のガラス扉の前と、向かい合うソファの座面。分析の打ち合わせでも同じ入口を通る。
export const TELECUBES = [
  { id: 1, entry: [25.25, 12.25], seats: [[31.5, 16.8, 3.01], [31.5, 7.95, 3.01]] },
  { id: 2, entry: [25.25, -0.75], seats: [[31.5, 4, 3.01], [31.5, -5, 3.01]] },
];

// ナビ用の格子はガラス扉も壁とみなすため、扉の手前からはモデルの実測に合わせて動く。
// 敷居を越え、扉枠（X=27.60）と机（X=28.87）の間で横を向いてソファに座る。帰りは逆順。
export function telecubePose(p) {
  const edge = Math.min(p.t, p.duration - p.t);
  const ease = (t) => { t = Math.min(1, Math.max(0, t)); return t * t * (3 - 2 * t); };
  const enter = ease(edge / 0.64);
  const side = ease((edge - 0.5) / 1);
  const sit = ease((edge - 1.15) / 0.78);
  const slide = ease((edge - 1.32) / 1.18);
  const [sx, sy] = p.seat;
  const aisleX = 28.2;
  const direction = p.t <= p.duration / 2 ? 1 : -1;
  return {
    x: p.x + (aisleX - p.x) * enter + (sx - aisleX) * slide,
    y: p.y + (sy - p.y) * side,
    yaw: p.yaw + Math.sign(sy - p.y) * direction * Math.PI / 2 * (1 - ease((edge - 0.98) / 0.65)),
    floor: 0.46 * ease((edge - 0.29) / 0.24),
    step: Math.sin((enter * 2 + side * 3) * Math.PI) * (1 - sit),
    sit,
  };
}
const CELL = 0.5;            // 碁盤の目の大きさ
const FINE = 0.25;           // 直線で歩けるかの判定に使う、細かい碁盤の目
const RADIUS = 1.0;          // 分身の半径（家具からこれだけ離れて歩く）
const STAND_UP_S = 1.0;      // 立ち上がる・座る時間
const WALK_MPS = 1.4;        // 歩く速さ（メートル/秒）
const STRIDE_M = 0.7;        // 歩幅（1歩 = 脚の振りの半周期）
const SKIP_RATE = 0.3;       // ルートごとに、そのターンは誰も歩かない確率（全員が一斉に歩かないように）

// 喧嘩：歩いている2人が CONTACT_M より近づいたら「接触」。接触の FIGHT_RATE の割合で取っ組み合いになり、
// FIGHT_S 秒のあと、2人とも怒ったまま速足（ANGRY_SPEED 倍）で自分の席へ戻る。
// 予定はターンの初めに 0.1 秒刻みで先に動かして決める（timeline）ので、全端末で同じ相手・同じ時刻・同じ勝ち負けになる。
// 怪獣戦の時刻表（office-kaiju.js と共有、ボタンを押してからの秒数）。怪獣は北の窓の外。
export const KAIJU = {
  X: -4, Y: 73, RISE_S: 3, CHARGE_S: 9, CLASH_S: 13, DECIDE_S: 21, IMPACT_S: 22,
  HIDE_S: 28, RETURN_S: 30, END_S: 50, COOLDOWN_S: 240,
  LAUNCH_S: 1.6, RESTORE_S: 60,   // 敗北した瞬間（IMPACT_S）から、吹き飛び終わるまで・復旧までの秒数
};
const kaijuEndMs = (start, won) => start + (won ? KAIJU.END_S : KAIJU.IMPACT_S + KAIJU.RESTORE_S) * 1000;
const RUN_MPS = 3.2;         // 集合する時の速さ（メートル/秒）

// ゾンビの襲来：誰かが喧嘩をすると、喧嘩ごとに ODDS 分の1の確率で、その喧嘩が終わった時に、東のロビーからゾンビの群れが入ってきて全員を襲う。
// 喧嘩と同じくターンの予定表（timeline）から時刻を決めるので、全端末で同じ時刻・同じ動きになる（サーバーは関わらない）。
// 時刻表は、襲来が始まってからの秒数。喧嘩はターン内に終わるので、襲来は次のターンのうちに終わる（END_S < 60）。
export const ZOMBIE = {
  ODDS: 319,             // 喧嘩1回ごとに、この数の1の確率で襲来する（キャラクターや服は関係ない）
  ALARM_S: 1.2,          // 気づいて逃げ出すまで
  SPAWN_GAP_S: 0.75,     // ゾンビが1体ずつ入ってくる間隔
  SINK_S: 34,            // ゾンビが崩れて床に沈み始める
  GONE_S: 38,            // ゾンビが消える
  RISE_S: 1.5,           // 消えたあと、しゃがんでいた人・倒れていた人が立ち上がるまで
  END_S: 56,             // 全員が自席に戻り終わる
  MPS: 1.1,              // ゾンビの歩く速さ（メートル/秒）
  STRIDE_M: 0.45,        // ゾンビの歩幅（すり足）
  CATCH_M: 0.75,         // つかまえる時の、体の中心どうしの距離（メートル）
  MIN: 10, MAX: 16,      // ゾンビの数（出勤者の2倍。この範囲に収める）
  DOOR: [37.25, 26.75],  // 東のロビーの外（外出の目的地と同じ）
};

export const FIGHT_S = 7;
export const FIGHT_PHASES = { grip: 0.6, throw: 4.4, down: 5.0, getUp: 6.0 };   // 寄る → つかみ合い → 投げ → 尻もち → 立つ（秒）
const FIGHT_RATE = 0.3;
const CONTACT_M = 0.5;       // 体の中心どうしの距離（メートル）
const GRAPPLE_M = 0.55;      // つかみ合っている時の距離
const PUSH_M = 0.6;          // 負けた方が押し飛ばされる距離
const ANGRY_SPEED = 1.3;
const STEP_S = 0.1;          // 予定を先に動かす刻み
const dist = (a, b) => Math.sqrt((b[0] - a[0]) * (b[0] - a[0]) + (b[1] - a[1]) * (b[1] - a[1]));   // Math.hypot はブラウザで最後の桁が違うことがあるので使わない

// 吹き出し（セリフ）：分身ごとに SPEECH_SLOT_S 秒の枠に区切り、枠ごとに「話すか」「いつ話すか」「どのセリフか」を決める。
// 移動中の独り言は未設定なら約半分の枠で表示。タイプで頻度を変えても、同じ席・時刻なら全端末でそろう。
export const SPEECH_SLOT_S = 30;
export const SPEECH_SHOW_S = 5;
const SPEECH_RATE = 0.5;

/** 32ビットの混ぜ関数（整数だけを使うので、どの端末でも同じ結果になる） */
export function hash32(...nums) {
  let h = 2166136261;
  for (const n of nums) {
    h ^= (n | 0);
    h = Math.imul(h, 16777619);
    h ^= h >>> 15;
    h = Math.imul(h, 2246822519);
    h ^= h >>> 13;
  }
  return h >>> 0;
}
const unit = (...nums) => hash32(...nums) / 4294967296;   // 0 以上 1 未満

/** 勝率は半々。サーバーが配った開始時刻の上位・下位ビットだけで決め、途中参加・帰社や再読み込みで勝敗が変わらないようにする。 */
export function teamWins(kaijuAt) {
  return unit(kaijuAt, Math.floor(kaijuAt / 4294967296), 53) < 0.5;
}

// 敗北時にパーツが外れるのは参戦者の約1/3。大人数でも3～4人までとし、どの端末でも同じ順に選ぶ。
function scatterSeats(kaijuAt, items) {
  const high = Math.floor(kaijuAt / 4294967296);
  const count = Math.min(Math.ceil(items.length / 3), 3 + hash32(kaijuAt, high, 59) % 2);
  return items.map(({ seatId }) => ({ seatId, rank: hash32(kaijuAt, high, seatId, 61) }))
    .sort((a, b) => a.rank - b.rank || a.seatId - b.seatId)
    .slice(0, count).map(({ seatId }) => seatId);
}

class MinHeap {
  constructor() { this.a = []; }
  get size() { return this.a.length; }
  push(item) {
    const a = this.a;
    a.push(item);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (a[p][0] <= a[i][0]) break;
      [a[p], a[i]] = [a[i], a[p]];
      i = p;
    }
  }
  pop() {
    const a = this.a, top = a[0], last = a.pop();
    if (a.length) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < a.length && a[l][0] < a[m][0]) m = l;
        if (r < a.length && a[r][0] < a[m][0]) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i], a[m]];
        i = m;
      }
    }
    return top;
  }
}

/**
 * その時刻に、この席の分身が話しているセリフの番号（0 以上 lineCount 未満）。話していなければ -1。
 * fade は、出る・消える時の透明度（0〜1）を返すために使える。
 */
export function speechAt(nowMs, seatId, lineCount, social) {
  const slot = Math.floor(nowMs / (SPEECH_SLOT_S * 1000));
  const sec = (nowMs - slot * SPEECH_SLOT_S * 1000) / 1000;
  const rate = social === 'E' ? 0.7 : social === 'I' ? 0.35 : SPEECH_RATE;
  if (unit(slot, seatId, 11) >= rate) return -1;
  const start = unit(slot, seatId, 13) * (SPEECH_SLOT_S - SPEECH_SHOW_S);
  if (sec < start || sec >= start + SPEECH_SHOW_S) return -1;
  return hash32(slot, seatId, 17) % lineCount;
}

export class OfficeNav {
  /**
   * @param layout office-layout.json（{bounds, items:[{kind,x0,y0,x1,y1}]}）
   * @param seatsData office-seats.json（{seats:[{id,x,y,rot,type,...}]}）
   * @param opts.unitsPerMeter モデルの1メートルあたりの長さ（歩く速さの換算に使う）
   */
  constructor(layout, seatsData, { unitsPerMeter = 5.6 } = {}) {
    this.layout = layout;
    this.items = layout.items;
    this.upm = unitsPerMeter;
    this.speed = WALK_MPS * unitsPerMeter;
    this.stride = STRIDE_M * unitsPerMeter;
    this.seats = new Map(seatsData.seats.map((s) => [s.id, s]));
    this.b = layout.bounds;
    this.nx = Math.ceil((this.b.x1 - this.b.x0) / CELL);
    this.ny = Math.ceil((this.b.y1 - this.b.y0) / CELL);
    // 通れない場所：家具の長方形を分身の半径ぶん広げて、碁盤の目に塗る（格子の中心だけで判定するので、少し余裕を見る）
    this.blocked = this.paint(CELL, RADIUS + CELL * 0.7, 2);
    // 細かい判定用（道を直線にまとめる時に使う）
    this.fine = this.paint(FINE, RADIUS, 1);
    this.fnx = Math.ceil((this.b.x1 - this.b.x0) / FINE);
    // 席から歩いて行ける場所（壁の外や、入口のない部屋は除く）
    this.reach = this.flood();
    this.stands = new Map();                              // 席ID → 椅子から立って出る場所
    for (const s of this.seats.values()) this.stands.set(s.id, this.standPoint(s));
    this.routes = this.buildRoutes();
    this.visits = this.routes.filter((r) => r.activity);
    this.pathCache = new Map();
    this.turnCache = null;
  }

  /** 長方形を r だけ広げて、大きさ cell の碁盤の目に塗る。枠から m 以内も塗る */
  paint(cell, r, m) {
    const b = this.b, nx = Math.ceil((b.x1 - b.x0) / cell), ny = Math.ceil((b.y1 - b.y0) / cell);
    const g = new Uint8Array(nx * ny);
    const fill = (x0, y0, x1, y1) => {     // 中心が (x0..x1, y0..y1) に入る格子
      const i0 = Math.max(0, Math.ceil((x0 - b.x0) / cell - 0.5)), i1 = Math.min(nx - 1, Math.floor((x1 - b.x0) / cell - 0.5));
      const j0 = Math.max(0, Math.ceil((y0 - b.y0) / cell - 0.5)), j1 = Math.min(ny - 1, Math.floor((y1 - b.y0) / cell - 0.5));
      for (let j = j0; j <= j1; j++) if (i0 <= i1) g.fill(1, j * nx + i0, j * nx + i1 + 1);
    };
    for (const it of this.items) fill(it.x0 - r, it.y0 - r, it.x1 + r, it.y1 + r);
    fill(b.x0 - 1, b.y0 - 1, b.x0 + m, b.y1 + 1); fill(b.x1 - m, b.y0 - 1, b.x1 + 1, b.y1 + 1);
    fill(b.x0 - 1, b.y0 - 1, b.x1 + 1, b.y0 + m); fill(b.x0 - 1, b.y1 - m, b.x1 + 1, b.y1 + 1);
    return g;
  }

  /** 最初の席の近くから、歩いて行ける格子をすべて調べる */
  flood() {
    const reach = new Uint8Array(this.nx * this.ny);
    const first = [...this.seats.values()][0];
    if (!first) return reach;
    let start = -1;
    const [ci, cj] = this.cellOf(first.x, first.y);
    for (let d = 0; d < 40 && start < 0; d++) {
      for (let j = cj - d; j <= cj + d && start < 0; j++) {
        for (let i = ci - d; i <= ci + d; i++) {
          if (i >= 0 && j >= 0 && i < this.nx && j < this.ny && !this.blocked[j * this.nx + i]) { start = j * this.nx + i; break; }
        }
      }
    }
    if (start < 0) return reach;
    const stack = [start];
    reach[start] = 1;
    while (stack.length) {
      const c = stack.pop(), i = c % this.nx, j = (c - i) / this.nx;
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const ni = i + di, nj = j + dj, n = nj * this.nx + ni;
        if (ni < 0 || nj < 0 || ni >= this.nx || nj >= this.ny || reach[n] || this.blocked[n]) continue;
        reach[n] = 1;
        stack.push(n);
      }
    }
    return reach;
  }

  // ---- 場所の判定 ----
  cellCenter(i, j) { return [this.b.x0 + (i + 0.5) * CELL, this.b.y0 + (j + 0.5) * CELL]; }
  cellOf(x, y) {
    return [Math.min(this.nx - 1, Math.max(0, Math.floor((x - this.b.x0) / CELL))),
            Math.min(this.ny - 1, Math.max(0, Math.floor((y - this.b.y0) / CELL)))];
  }
  inBounds(x, y, m) { return x > this.b.x0 + m && x < this.b.x1 - m && y > this.b.y0 + m && y < this.b.y1 - m; }
  /** 点が、家具の長方形を r だけ広げた中にあるか */
  inside(x, y, r) {
    for (const it of this.items) {
      if (x > it.x0 - r && x < it.x1 + r && y > it.y0 - r && y < it.y1 + r) return true;
    }
    return false;
  }
  /** 半径 r の分身が、この点に立てるか（家具に触れず、枠の中） */
  clear(x, y, r = RADIUS) {
    if (r !== RADIUS) return this.inBounds(x, y, 1) && !this.inside(x, y, r);
    if (!this.inBounds(x, y, 1)) return false;
    return !this.fine[Math.floor((y - this.b.y0) / FINE) * this.fnx + Math.floor((x - this.b.x0) / FINE)];
  }
  /** 2点の間を、家具に触れずに直線で歩けるか */
  lineClear(a, b, r = RADIUS) {
    const len = dist(a, b);
    const n = Math.max(1, Math.ceil(len / 0.25));
    for (let k = 0; k <= n; k++) {
      const t = k / n;
      if (!this.clear(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, r)) return false;
    }
    return true;
  }

  /** (x,y) に一番近い、歩ける格子の中心を返す */
  findFree(x, y) {
    const [ci, cj] = this.cellOf(x, y);
    for (let d = 0; d < 60; d++) {
      let best = null, bd = Infinity;
      for (let j = cj - d; j <= cj + d; j++) {
        for (let i = ci - d; i <= ci + d; i++) {
          if (Math.max(Math.abs(i - ci), Math.abs(j - cj)) !== d) continue;
          if (i < 0 || j < 0 || i >= this.nx || j >= this.ny || !this.reach[j * this.nx + i]) continue;
          const [cx, cy] = this.cellCenter(i, j);
          const dd = (cx - x) ** 2 + (cy - y) ** 2;
          if (dd < bd) { bd = dd; best = [cx, cy]; }
        }
      }
      if (best) return best;
    }
    return null;
  }

  /** 椅子から立った時に出る場所：椅子の背もたれ側（机と反対側） */
  standPoint(seat) {
    // 長いソファは背後が会議室の壁。壁の反対側へ出ず、近い方の端から降りる。
    const sofa = this.layout.anchors?.sofa;
    if (seat.type === 'sofa' && sofa) {
      const side = seat.x < (sofa[0] + sofa[2]) / 2 ? sofa[0] : sofa[2] + 2;
      return this.findFree(side, seat.y - 1);
    }
    const fx = Math.sin(seat.rot), fy = -Math.cos(seat.rot);   // 椅子の正面（机の方向）
    const dist = seat.type === 'lounge_chair' ? 3.4 : 3.8;
    return this.findFree(seat.x - fx * dist, seat.y - fy * dist);
  }

  // ---- 道探索（A*） ----
  astar(a, b) {
    const s = this.cellOf(a[0], a[1]), g = this.cellOf(b[0], b[1]);
    const nx = this.nx, ny = this.ny;
    const idx = (i, j) => j * nx + i;
    const dist = new Map([[idx(...s), 0]]);
    const from = new Map();
    const open = new MinHeap();
    const h = (i, j) => { const dx = Math.abs(i - g[0]), dy = Math.abs(j - g[1]); return 10 * (dx + dy) - 6 * Math.min(dx, dy); };
    open.push([h(...s), idx(...s), s[0], s[1]]);
    const done = new Set();
    const free = (i, j) => i >= 0 && j >= 0 && i < nx && j < ny && !this.blocked[idx(i, j)];
    while (open.size) {
      const [, id, i, j] = open.pop();
      if (done.has(id)) continue;
      done.add(id);
      if (i === g[0] && j === g[1]) {
        const cells = [];
        for (let c = id; c !== undefined; c = from.get(c)) cells.push([c % nx, Math.floor(c / nx)]);
        return cells.reverse().map(([ci, cj]) => this.cellCenter(ci, cj));
      }
      for (let dj = -1; dj <= 1; dj++) {
        for (let di = -1; di <= 1; di++) {
          if (!di && !dj) continue;
          const ni = i + di, nj = j + dj;
          if (!free(ni, nj)) continue;
          if (di && dj && (!free(i + di, j) || !free(i, j + dj))) continue;   // 角をかすめない
          const nid = idx(ni, nj);
          const cost = dist.get(id) + (di && dj ? 14 : 10);
          if (cost < (dist.get(nid) ?? Infinity)) {
            dist.set(nid, cost);
            from.set(nid, id);
            open.push([cost + h(ni, nj), nid, ni, nj]);
          }
        }
      }
    }
    return null;
  }

  /** 2点の間の道。碁盤の目の折れ線を、見通せる所まで直線にまとめる */
  route(a, b) {
    const cells = this.astar(a, b);
    if (!cells) return null;
    const out = [cells[0]];
    let i = 0;
    while (i < cells.length - 1) {
      let j = cells.length - 1;
      while (j > i + 1 && !this.lineClear(cells[i], cells[j])) j--;
      out.push(cells[j]);
      i = j;
    }
    return out;
  }

  // ---- ルート（目的地の並び） ----
  buildRoutes() {
    // 目印（office-layout.json の anchors・tables。Blender の家具の外枠）。無い時は、そのルートを使わない
    const A = this.layout.anchors || {};
    const T = Object.fromEntries((this.layout.tables || []).map((t) => [t.label, t]));
    const mid = (r) => [(r[0] + r[2]) / 2, (r[1] + r[3]) / 2];
    /** 長方形を d だけ広げた四隅（1周する道） */
    const around = (r, d) => [[r[0] - d, r[1] - d], [r[2] + d, r[1] - d], [r[2] + d, r[3] + d], [r[0] - d, r[3] + d]];
    const has = (...rs) => rs.every(Boolean);
    const { copier, lounge, partition, modju, shelf, desk1, desk2, conference } = A;
    const ta = T.A?.area, tb = T.B?.area, tc = T.C?.area;
    const aisleBC = has(tb, tc) ? (tb[0] + tc[2]) / 2 : 0;                  // 中の机と西の机の間の通路
    const aisleWest = has(tc) ? tc[0] - 4 : 0;                               // 西の机のさらに西の通路
    const aisleAB = has(tb, partition) ? (tb[2] + partition[0]) / 2 : 0;     // 中の机と、ついたての間の通路
    const north = has(tb) ? tb[3] + 3 : 0;                                   // 机の列の北側
    const center = has(lounge) ? lounge[1] - 4 : 0;                          // ラウンジの南（フロア中央の通路）
    // 1ターンに1ルート1人まで。目的地は、いちばん近い歩ける場所に自動で合わせる。
    // dwell は最後の目的地で立ち止まる秒数の範囲（1周するルートは 0）
    const defs = [
      { name: 'コピー機へ', points: has(copier) ? [[mid(copier)[0], copier[1] - 3]] : [], dwell: [6, 10] },
      { name: 'コピー機の前を通って西へ', points: has(copier) ? [[mid(copier)[0], copier[1] - 3.5], [copier[0] - 18, copier[1] - 3.5]] : [], dwell: [3, 6] },
      { name: 'ラウンジ前へ', points: has(lounge) ? [[mid(lounge)[0], lounge[1] - 3]] : [], dwell: [6, 12] },
      { name: 'ラウンジの東側へ', points: has(lounge) ? [[lounge[2] + 2.5, mid(lounge)[1]]] : [], dwell: [4, 8] },
      { name: 'ラウンジの西側へ', points: has(lounge) ? [[lounge[0] - 2.5, mid(lounge)[1]]] : [], dwell: [4, 8] },
      { name: 'ラウンジの前を東西に横切る', points: has(lounge) ? [[lounge[0] - 3, center], [lounge[2] + 4, center]] : [], dwell: [2, 5] },
      { name: 'ついたての北の端へ', points: has(partition) ? [[mid(partition)[0], partition[3] + 3]] : [], dwell: [4, 8] },
      { name: 'ついたての南の端へ', points: has(partition) ? [[mid(partition)[0] - 2, partition[1] - 3]] : [], dwell: [4, 8] },
      { name: 'ついたての西の通路', points: has(tb, partition) ? [[aisleAB, north], [aisleAB, tb[1] + 2]] : [], dwell: [2, 5] },
      { name: '東の机を1周', points: has(ta, partition) ? around([partition[0], ta[1], ta[2], ta[3]], 3) : [], dwell: [0, 0] },
      { name: '東の机の東側へ', points: has(ta) ? [[ta[2] + 4, mid(ta)[1]]] : [], dwell: [4, 8] },
      { name: '南東の隅へ', points: has(ta) ? [[ta[2] + 8, ta[1]]] : [], dwell: [4, 8] },
      { name: '中と西の机の間の通路', points: has(tb, tc) ? [[aisleBC, north], [aisleBC, tb[1] + 2]] : [], dwell: [2, 5] },
      { name: '西の机の西の通路', points: has(tc) ? [[aisleWest, north], [aisleWest, tc[1] + 2]] : [], dwell: [2, 5] },
      { name: '中の机の北側を通る', points: has(tb) ? [[tb[0] - 1, north], [tb[2] + 1, north]] : [], dwell: [2, 5] },
      { name: '西の机の北側を通る', points: has(tc) ? [[tc[2] + 1, north], [tc[0] - 1, north]] : [], dwell: [2, 5] },
      { name: '西の事務机へ', points: has(desk1) ? [[desk1[2] + 3, mid(desk1)[1]]] : [], dwell: [5, 9] },
      { name: '南西の事務机へ', points: has(desk2) ? [[desk2[2] + 3, mid(desk2)[1]]] : [], dwell: [5, 9] },
      { name: 'くつろぎスペースを1周', points: has(modju) ? around([modju[0] + 9, modju[1] + 9, modju[2], modju[3] - 8], 0) : [], dwell: [0, 0] },
      { name: '棚へ', points: has(shelf) ? [[shelf[2] + 2.5, mid(shelf)[1]]] : [], dwell: [5, 9] },
      { name: 'フロア中央の通路を東へ', points: has(tc, lounge) ? [[tc[0], center - 4], [lounge[2] + 3, center - 4]] : [], dwell: [2, 5] },
      { name: 'フロア中央の通路を西へ', points: has(tc, lounge) ? [[lounge[2] + 3, center - 7], [tc[0] - 3, center - 7]] : [], dwell: [2, 5] },
      { name: 'フロアをぶらぶら', points: has(tb, lounge) ? [[tb[0] - 8, center], [lounge[0] - 4, north + 2], [mid(tb)[0], center + 6]] : [], dwell: [3, 6] },
    ];
    // office.glb の実測値。歩くのは家具の手前まで。座面への移動は滞在中だけ描画し、
    // 復路や怪獣戦への集合には必ず通路上の点を使う。seat は [x, y, 床からの高さ]。
    if (modju) defs.push(
      { name: 'くつろぎ部屋で昼寝', activity: 'nap', points: [[-40.25, 33.25]], seat: [-40.25, 37.1, 3], yaw: 0, dwell: [14, 20] },
      { name: 'くつろぎ部屋でボール遊び', activity: 'play', points: [[-35.25, 29.25]], yaw: -0.8, dwell: [10, 16] },
    );
    if (conference) defs.push(
      { name: '会議室で打ち合わせ', activity: 'meeting', points: [[16.25, 36.75]], seat: [11.8, 37, 2.58], yaw: 0, dwell: [12, 18] },
      { name: 'ロビーから外出', activity: 'outside', points: [[31.25, 26.75], [37.25, 26.75]], yaw: Math.PI / 2, dwell: [8, 15] },
      { name: '会議室で発表', activity: 'meeting', points: [[16.25, 28.75]], yaw: -Math.PI / 2, dwell: [10, 16] },
    );
    // 1室に通常の訪問は1人まで。打ち合わせで使う手前の席を空けて奥に詰める。
    if (conference) for (const cube of TELECUBES) {
      const [, y, z] = cube.seats[cube.id - 1];
      defs.push({ name: 'テレキューブ' + cube.id + 'で通話', activity: 'telecube', points: [cube.entry],
        seat: [34.8, y, z], yaw: y > cube.entry[1] ? 0 : Math.PI, dwell: [13, 18] });
    }
    const routes = [];
    for (const def of defs) {
      if (!def.points.length) continue;
      const points = def.points.map(([x, y]) => this.findFree(x, y));
      // モデル変更で入口がふさがった時、別の部屋で寝たり外出したりしない。
      if (points.some((p, i) => !p || (def.activity && dist(p, def.points[i]) > CELL))) continue;
      routes.push({ id: routes.length, ...def, points });
    }
    return routes;
  }

  /** 席 → ルート の道（席→立つ場所→目的地…→立つ場所→席）。通れなければ null */
  pathFor(seatId, routeId) {
    const key = seatId * 64 + routeId;   // ルートは最大64本まで
    if (this.pathCache.has(key)) return this.pathCache.get(key);
    const seat = this.seats.get(seatId), rt = this.routes[routeId], stand = this.stands.get(seatId);
    let result = null;
    if (seat && rt && stand) {
      const nodes = [stand, ...rt.points, stand];
      const pts = [[seat.x, seat.y]];
      let ok = true, dwellAt = -1;
      for (let k = 0; k < nodes.length - 1 && ok; k++) {
        const leg = this.route(nodes[k], nodes[k + 1]);
        if (!leg) { ok = false; break; }
        pts.push(...leg);
        if (k === nodes.length - 3) dwellAt = pts.length - 1;   // 最後の目的地に着いた点
      }
      if (ok) {
        pts.push([seat.x, seat.y]);
        const cum = [0];
        for (let k = 1; k < pts.length; k++) cum.push(cum[k - 1] + dist(pts[k - 1], pts[k]));
        result = { pts, cum, len: cum[cum.length - 1], dwellDist: rt.dwell[1] > 0 && dwellAt >= 0 ? cum[dwellAt] : -1 };
      }
    }
    this.pathCache.set(key, result);
    return result;
  }

  /** 指定された席の道だけを maxMs ミリ秒ずつ先読みする。未計算の道の数を返す。 */
  warmUp(maxMs = 3, seatIds = this.seats.keys()) {
    const t0 = Date.now();
    let remaining = 0;
    for (const seatId of seatIds) {
      for (const rt of this.routes) {
        if (this.pathCache.has(seatId * 64 + rt.id)) continue;
        if (remaining || Date.now() - t0 >= maxMs) remaining++;
        else this.pathFor(seatId, rt.id);
      }
    }
    return remaining;
  }

  // ---- ターンごとの割り当て ----
  /** そのターンに歩く人とルート。participants は、ターンの開始時点で座っていた席のID */
  assignments(turn, participants) {
    const key = turn + ':' + participants.join(',');
    if (this.turnCache?.key === key) return this.turnCache.value;
    const value = [];
    const taken = new Set();
    // 先頭から埋めるだけだと、少人数のときに同じ行き先ばかりになる。
    // 1人なら隔ターン、複数人なら毎ターン、別室や外出を1つ優先。残りも全端末で同じ順に混ぜる。
    const solo = participants.length === 1;
    const index = solo ? Math.floor(turn / 2) : turn;
    const priority = !this.visits.length || (solo && turn % 2) ? null : this.visits[index % this.visits.length];
    const order = this.routes.map((rt) => ({ rt, rank: rt === priority ? -1 : hash32(turn, rt.id, 19) }));
    order.sort((a, b) => a.rank - b.rank);
    for (const { rt } of order) {
      if (taken.size === participants.length) break;
      if (rt !== priority && unit(turn, rt.id, 7) < SKIP_RATE) continue;
      let best = null, bestH = -1;
      for (const id of participants) {                           // 最大ハッシュ：メンバーが変わっても他の人は変わりにくい
        if (taken.has(id)) continue;
        const hv = hash32(turn, rt.id, id);
        if (hv > bestH) { bestH = hv; best = id; }
      }
      if (best == null) continue;
      const path = this.pathFor(best, rt.id);
      if (!path) continue;
      const dwell = rt.dwell[0] + unit(turn, rt.id, best, 3) * (rt.dwell[1] - rt.dwell[0]);
      const walkS = path.len / this.speed;
      const dur = STAND_UP_S * 2 + walkS + (path.dwellDist >= 0 ? dwell : 0);
      const room = TURN_MS / 1000 - dur - 1;
      if (room <= 0) continue;                                   // 1ターンに収まらないルートは使わない
      taken.add(best);
      value.push({ seatId: best, routeId: rt.id, start: 0.5 + unit(turn, rt.id, best, 5) * room, dwell: path.dwellDist >= 0 ? dwell : 0, path, dur });
    }
    this.turnCache = { key, value };
    return value;
  }

  // ---- 喧嘩を含めた、ターンの予定表 ----
  /**
   * そのターンの予定（assignments の各人に、喧嘩の予定 fight を足したもの）。
   * ターンを STEP_S 秒刻みで先に動かし、歩いている2人が近づいたら、FIGHT_RATE の割合で喧嘩にする。
   * 喧嘩した2人は、その時点から「喧嘩 → 怒ったまま席へ戻る」に予定を書き換える（それより前の動きは変わらない）。
   */
  timeline(turn, participants) {
    const key = turn + ':' + participants.join(',');
    if (this.timelineCache?.key === key) return this.timelineCache.value;
    const plans = this.assignments(turn, participants).map((a) => ({ ...a, fight: null, end: a.start + a.dur }));
    const contact = CONTACT_M * this.upm;
    const checked = new Set();          // そのターンで、もう調べた2人の組
    const busy = new Set();             // 喧嘩した人（そのターンは、もう喧嘩しない）
    const steps = Math.floor(TURN_MS / 1000 / STEP_S);
    for (let i = 0; i < steps; i++) {
      const sec = i * STEP_S;
      const moving = [];
      for (const p of plans) {
        if (busy.has(p.seatId)) continue;
        const m = this.motion(p, sec);
        if (m.state === 'walk' || m.state === 'idle') moving.push([p, m]);
      }
      for (let a = 0; a < moving.length; a++) {
        for (let b = a + 1; b < moving.length; b++) {
          const [pa, ma] = moving[a], [pb, mb] = moving[b];
          if (busy.has(pa.seatId) || busy.has(pb.seatId)) continue;
          const dx = mb.x - ma.x, dy = mb.y - ma.y;
          if (dx * dx + dy * dy >= contact * contact) continue;
          const lo = Math.min(pa.seatId, pb.seatId), hi = Math.max(pa.seatId, pb.seatId);
          const pair = lo * 1000 + hi;
          if (checked.has(pair)) continue;
          checked.add(pair);
          if (unit(turn, lo, hi, 23) >= FIGHT_RATE) continue;    // すれ違うだけ
          if (this.startFight(turn, sec, pa, ma, pb, mb)) { busy.add(pa.seatId); busy.add(pb.seatId); }
        }
      }
    }
    plans.contacts = checked.size;      // 接触した組の数（試験用）
    this.timelineCache = { key, value: plans };
    return plans;
  }

  /** 2人の喧嘩の予定を作る。喧嘩のあとの戻り道が無い、またはターンに収まらない時は false（喧嘩にしない） */
  startFight(turn, sec, pa, ma, pb, mb) {
    const lo = Math.min(pa.seatId, pb.seatId), hi = Math.max(pa.seatId, pb.seatId);
    const loser = hash32(turn, lo, hi, 29) & 1 ? lo : hi;
    let ux = mb.x - ma.x, uy = mb.y - ma.y;                     // a から b への向き
    const d = Math.sqrt(ux * ux + uy * uy);
    if (d > 1e-6) { ux /= d; uy /= d; } else { ux = Math.sin(ma.yaw); uy = -Math.cos(ma.yaw); }
    const mx = (ma.x + mb.x) / 2, my = (ma.y + mb.y) / 2, g = GRAPPLE_M * this.upm / 2, push = PUSH_M * this.upm;
    const make = (p, m, sign) => {                              // sign: a は -1、b は +1（中間点からの向き）
      const grip = [mx + sign * ux * g, my + sign * uy * g];
      const toPartner = [-sign * ux, -sign * uy];
      const role = p.seatId === loser ? 'lose' : 'win';
      const rest = role === 'lose' ? [grip[0] - toPartner[0] * push, grip[1] - toPartner[1] * push] : grip;
      const seat = this.seats.get(p.seatId), stand = this.stands.get(p.seatId);
      const leg = stand && this.route(rest, stand);
      if (!leg) return null;
      const pts = [rest, ...leg, [seat.x, seat.y]];
      const cum = [0];
      for (let k = 1; k < pts.length; k++) cum.push(cum[k - 1] + dist(pts[k - 1], pts[k]));
      const len = cum[cum.length - 1];
      const end = sec + FIGHT_S + len / (this.speed * ANGRY_SPEED) + STAND_UP_S;
      return { t0: sec, role, partner: null, from: [m.x, m.y], grip, rest, toPartner, sway: [ux, uy],
               path: { pts, cum, len }, end, key: hash32(turn, lo, hi, Math.round(sec / STEP_S)) };
    };
    const fa = make(pa, ma, -1), fb = make(pb, mb, 1);
    if (!fa || !fb || Math.max(fa.end, fb.end) > TURN_MS / 1000 - 0.5) return false;   // 1ターンに収まらない
    fa.partner = pb.seatId; fb.partner = pa.seatId;
    pa.fight = fa; pa.end = fa.end;
    pb.fight = fb; pb.end = fb.end;
    return true;
  }

  /**
   * 予定 p の人の、ターンの開始から sec 秒の姿。
   * state: sit | standup | walk | idle | visit | sitdown | fight。visit の時は activity と滞在の経過秒 t、全体の秒数 duration。
   * 喧嘩のあとの戻り道は walk に angry: true と rt（戻り始めてからの秒）・key が付く
   */
  motion(p, sec) {
    const s = this.seats.get(p.seatId);
    const sit = { x: s.x, y: s.y, yaw: s.rot, state: 'sit', t: 0, phase: 0 };
    const t = sec - p.start, len = p.end - p.start;
    if (t < 0 || t > len) return sit;
    if (t < STAND_UP_S) return { ...sit, state: 'standup', t: t / STAND_UP_S };
    if (t > len - STAND_UP_S) return { ...sit, state: 'sitdown', t: 1 - (t - (len - STAND_UP_S)) / STAND_UP_S };
    const f = p.fight;
    if (f && sec >= f.t0) {
      const ft = sec - f.t0;
      if (ft < FIGHT_S) return { ...this.fightPlace(f, ft), state: 'fight', t: ft, role: f.role, partner: f.partner, key: f.key, phase: 0 };
      const d = Math.min(f.path.len, (ft - FIGHT_S) * this.speed * ANGRY_SPEED);
      const at = this.at(f.path, d);
      return { x: at.x, y: at.y, yaw: at.yaw, state: 'walk', t: 0, phase: (d / this.stride) * Math.PI, angry: true, rt: ft - FIGHT_S, key: f.key };
    }
    const w = t - STAND_UP_S;                                    // 歩き始めてからの時間
    const { len: plen, dwellDist } = p.path;
    let d, state = 'walk';
    if (dwellDist < 0) d = Math.min(plen, w * this.speed);       // 立ち止まらないルート（1周）
    else {
      const toDwell = dwellDist / this.speed;                    // 最後の目的地に着くまでの時間
      if (w < toDwell) d = w * this.speed;
      else if (w < toDwell + p.dwell) {
        const rt = this.routes[p.routeId];
        if (rt.activity) {
          const [x, y] = rt.points.at(-1);
          return { x, y, yaw: rt.yaw, state: 'visit', activity: rt.activity, seat: rt.seat,
            t: w - toDwell, duration: p.dwell, phase: 0, hidden: rt.activity === 'outside' };
        }
        d = dwellDist; state = 'idle';
      } else d = Math.min(plen, dwellDist + (w - toDwell - p.dwell) * this.speed);
    }
    const at = this.at(p.path, d);
    if (this.routes[p.routeId].activity === 'outside' && Math.abs(d - dwellDist) < this.speed * 1.6) {
      return { ...at, state, t: 0, phase: (d / this.stride) * Math.PI, outing: d < dwellDist ? 'leave' : 'return' };
    }
    return { x: at.x, y: at.y, yaw: at.yaw, state, t: 0, phase: (d / this.stride) * Math.PI };
  }

  /** 喧嘩中の位置と向き：寄る → つかみ合って押し合う（2人で同じ向きに揺れる）→ 負けた方は押し飛ばされる */
  fightPlace(f, ft) {
    const P = FIGHT_PHASES;
    const yaw = Math.atan2(f.toPartner[0], -f.toPartner[1]);
    const ease = (x) => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x); };
    if (ft < P.grip) {
      const e = ease(ft / P.grip);
      return { x: f.from[0] + (f.grip[0] - f.from[0]) * e, y: f.from[1] + (f.grip[1] - f.from[1]) * e, yaw };
    }
    if (ft < P.throw) {
      const sway = Math.sin((ft - P.grip) * Math.PI * 2 * 0.8) * 0.12 * this.upm;
      return { x: f.grip[0] + f.sway[0] * sway, y: f.grip[1] + f.sway[1] * sway, yaw };
    }
    const e = ease((ft - P.throw) / (P.down - P.throw));
    return { x: f.grip[0] + (f.rest[0] - f.grip[0]) * e, y: f.grip[1] + (f.rest[1] - f.grip[1]) * e, yaw };
  }

  // ---- 各着席者の、その時刻の姿 ----
  /**
   * @param nowMs 時刻（サーバーの時刻に合わせたもの）
   * @param seated 着席中の席 [{id, since}]
   * @param kaijuAt 怪獣ボタンが押された時刻（サーバーの時刻）。イベントがなければ null
   * @param zombie ゾンビ襲来 { at: 開始時刻, roster: 気づいた時の名簿, away: 別室との行き来の途中で、襲われない人 }（zombieAt を参照）。なければ null
   * @returns Map(席ID → {x, y, yaw, state, t, phase, ...})  state: sit | standup | walk | idle | visit | sitdown | fight | battle | cower | zdown
   *   （motion・kaijuMotion・zombieMotion を参照）
   */
  poses(nowMs, seated, kaijuAt = null, zombie = null) {
    if (kaijuAt != null && nowMs >= kaijuAt) {
      const won = teamWins(kaijuAt), end = kaijuEndMs(kaijuAt, won);
      if (nowMs < end) {
        const sec = (nowMs - kaijuAt) / 1000;
        const out = this.sitting(seated);
        if (!won && sec >= KAIJU.IMPACT_S) {
          // 途中参加者も含めて全員を隠す。吹き飛ぶ間だけ、対戦に参加した人の姿を下で上書きする。
          for (const pose of out.values()) {
            pose.hidden = true;
            pose.kaiju = true;
          }
          if (sec >= KAIJU.IMPACT_S + KAIJU.LAUNCH_S) return out;
        }
        const plan = this.kaijuPlan(kaijuAt, seated);
        for (const p of plan.items) out.set(p.seatId, this.kaijuMotion(p, sec));
        return out;
      }
      // 席に戻ったあとは、次のターンが始まるまで座ったまま（ターンの途中から急に歩き出さないように）
      if (Math.floor(nowMs / TURN_MS) * TURN_MS < end) return this.sitting(seated);
    }
    if (zombie && nowMs >= zombie.at && nowMs < this.zombieUntil(zombie.at) && !this.zombieCancelled(zombie.at, kaijuAt)) {
      // 席に戻ったあとは、次のターンが始まるまで座ったまま
      const sec = (nowMs - zombie.at) / 1000;
      const out = this.sitting(seated);
      if (sec < ZOMBIE.END_S) {
        for (const p of this.zombiePlan(zombie.at, seated, zombie.roster, zombie.away).items) out.set(p.seatId, this.zombieMotion(p, sec));
      }
      return out;
    }
    return this.turnPoses(nowMs, seated);
  }

  /** 全員が座っている姿 */
  sitting(seated) {
    const out = new Map();
    for (const { id } of seated) {
      const s = this.seats.get(id);
      if (s) out.set(id, { x: s.x, y: s.y, yaw: s.rot, state: 'sit', t: 0, phase: 0 });
    }
    return out;
  }

  /** そのターンにふだんの動き（散歩・喧嘩）をする人。報告を受ける人は散歩や喧嘩に出ず、自席で仕事をする */
  turnParticipants(turn, seated) {
    const turnStart = turn * TURN_MS;
    return seated.filter((p) => !p.fixed && (p.since ?? 0) <= turnStart && this.seats.has(p.id)).map((p) => p.id).sort((a, b) => a - b);
  }

  /** ふだんの姿（ターンごとのルート歩き・喧嘩） */
  turnPoses(nowMs, seated) {
    const turn = Math.floor(nowMs / TURN_MS);
    const turnStart = turn * TURN_MS;
    const sec = (nowMs - turnStart) / 1000;
    const out = this.sitting(seated);
    const participants = this.turnParticipants(turn, seated);
    for (const p of this.timeline(turn, participants)) {
      if (!out.has(p.seatId)) continue;
      const m = this.motion(p, sec);
      // 喧嘩の相手が途中で帰社した時は、その場で怒って立っている（予定どおりの時刻に席へ戻る）
      if (m.state === 'fight' && !out.has(m.partner)) { m.state = 'idle'; m.angry = true; }
      out.set(p.seatId, m);
    }
    return out;
  }

  /** メインフロアの通路に、互いに重ならないように前後をずらした3列を作る。少人数なら中央から埋める。 */
  battleSpots(count) {
    // 1列に収まる人数なら、名前や掲げた星が隣の分身と重ならないよう横に広がる。
    if (count <= 9) {
      const spacing = Math.min(12, 56 / Math.max(1, count - 1));
      const row = Array.from({ length: count }, (_, i) => this.findFree(-6 + (i - (count - 1) / 2) * spacing, 4));
      if (row.every((p, i) => p && (!i || dist(row[i - 1], p) > 5))) return row;
    }
    if (this._spots) return this._spots;
    const spots = [];
    // [左端の x, 列の y, 人数]。北側の列は東にラウンジがあるため短い。
    for (const [left, y, count] of [[-37.5, 9.5, 6], [-41, 4, 10], [-37.5, -1.5, 9]]) {
      for (let i = 0; i < count; i++) {
        const p = this.findFree(left + 7 * i, y);
        if (p && spots.every((s) => dist(s, p) > 5)) spots.push(p);
      }
    }
    const center = [-6, 4];
    this._spots = spots.sort((a, b) => dist(a, center) - dist(b, center));
    return this._spots;
  }

  /** ボタンを押した時に出勤していた人だけ、席または滞在先から集合する。戻り道は必ず自席へ。 */
  kaijuPlan(kaijuAt, seated) {
    const members = seated.filter((p) => (p.since ?? 0) <= kaijuAt && this.seats.has(p.id));
    const ids = members.map((p) => p.id).sort((a, b) => a - b);
    const key = kaijuAt + ':' + ids.join(',');
    if (this.kaijuCache?.key === key) return this.kaijuCache.value;
    const base = this.turnPoses(kaijuAt, members);
    const spots = this.battleSpots(ids.length), seed = kaijuAt % 1000003;
    const won = teamWins(kaijuAt), items = [];
    const path = (pts) => {
      const cum = [0];
      for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + dist(pts[i - 1], pts[i]));
      return { pts, cum, len: cum.at(-1) };
    };
    // 自席から近い人を優先して立ち位置を割り当てる。等距離の時は席ID順。
    const remaining = ids.filter((id) => this.stands.get(id));
    for (let i = 0; remaining.length; i++) {
      const spot = spots[i] ?? this.stands.get(remaining[0]);
      const distance = (id) => dist(this.stands.get(id), spot);
      const id = remaining.reduce((a, b) => distance(a) <= distance(b) ? a : b);
      remaining.splice(remaining.indexOf(id), 1);
      const seat = this.seats.get(id), stand = this.stands.get(id), initial = base.get(id);
      const moving = ['walk', 'idle', 'fight', 'visit'].includes(initial.state);
      const from = [initial.x, initial.y];
      // 椅子やソファから降りかけている時は、その席の出口を通る（最寄りの升目は壁の向こうの場合がある）。
      const onSeat = !moving || dist(from, stand) + dist(from, [seat.x, seat.y]) <= dist([seat.x, seat.y], stand) + 0.01;
      const start = onSeat ? stand : this.findFree(...from) ?? stand;
      const toSpot = this.route(start, spot);
      const back = this.route(spot, stand);
      if (!toSpot || !back) continue;
      const run = path([from, ...toSpot]);
      const ret = path([...back, [seat.x, seat.y]]);
      const t0 = initial.state === 'sit' ? 1 + unit(seed, id, 41) : 0;
      const runFrom = t0 + (moving ? 0 : (1 - initial.t) * STAND_UP_S);
      // 別室からの長い道でも合流に間に合うよう、必要な時だけ速く走る。
      const arrive = Math.min(KAIJU.CHARGE_S, runFrom + run.len / (RUN_MPS * this.upm));
      const backFrom = KAIJU.RETURN_S + unit(seed, id, 43) * 1.5;
      const sitFrom = Math.min(KAIJU.END_S - STAND_UP_S, backFrom + ret.len / this.speed);
      items.push({ seatId: id, from, moving, initial, t0, runFrom, arrive, run, ret, backFrom, sitFrom, spot, won });
    }
    const scatteredSeatIds = won ? [] : scatterSeats(kaijuAt, items);
    const value = { items, end: kaijuEndMs(kaijuAt, won), won, scatteredSeatIds };
    this.kaijuCache = { key, value };
    return value;
  }

  /** 集合 → 全員で怪獣の方を向いて戦う → 勝利時は歩いて自席へ。敗北後の非表示と復旧は poses で全席を一括処理。 */
  kaijuMotion(p, sec) {
    const seat = this.seats.get(p.seatId);
    const sit = { x: seat.x, y: seat.y, yaw: seat.rot, state: 'sit', t: 0, phase: 0 };
    if (sec < p.t0) return p.initial;
    if (sec < p.runFrom) return { ...sit, state: 'standup', t: 1 - (p.runFrom - sec) / STAND_UP_S };
    if (sec >= p.arrive && sec < p.backFrom) {
      const [x, y] = p.spot;
      return { x, y, yaw: Math.atan2(KAIJU.X - x, y - KAIJU.Y), state: 'battle', t: sec, phase: 0,
        kaiju: true, won: p.won, seatId: p.seatId };
    }
    if (sec < p.sitFrom) {
      const relieved = sec >= p.backFrom;
      const [route, start, end] = relieved ? [p.ret, p.backFrom, p.sitFrom] : [p.run, p.runFrom, p.arrive];
      const d = route.len * (sec - start) / (end - start);
      return { ...this.at(route, d), state: 'walk', t: 0, phase: (d / this.stride) * Math.PI, kaiju: true, relieved, won: p.won };
    }
    if (sec < p.sitFrom + STAND_UP_S) return { ...sit, state: 'sitdown', t: 1 - (sec - p.sitFrom) / STAND_UP_S };
    return sit;
  }

  // ---- ゾンビの襲来 ----
  /** その喧嘩でゾンビが目覚めるか（喧嘩ごとに ODDS 分の1。喧嘩の番号から決めるので、全端末で同じになる） */
  zombieFight(f) {
    return hash32(f.key, 41) % ZOMBIE.ODDS === 0;
  }

  /** そのターンで、ゾンビが目覚める喧嘩がいちばん早く終わる時刻（ターンの初めからの秒）。なければ null */
  zombieTrigger(turn, participants) {
    const key = turn + ':' + participants.join(',');
    this.zombieTriggers ??= new Map();
    if (this.zombieTriggers.has(key)) return this.zombieTriggers.get(key);
    let sec = null;
    for (const p of this.timeline(turn, participants)) {
      const f = p.fight;
      if (!f || !this.zombieFight(f)) continue;
      const end = f.t0 + FIGHT_S;
      if (sec == null || end < sec) sec = end;
    }
    if (this.zombieTriggers.size > 32) this.zombieTriggers.clear();
    this.zombieTriggers.set(key, sec);
    return sec;
  }

  /**
   * 今続いているゾンビ襲来の開始時刻（ミリ秒）。襲来のあと、次のターンまで座っている間も含む。なければ null。
   * seated は、ふだんの動き（喧嘩）を画面に出す時と同じ名簿。画面は襲来に気づいた時の名簿と開始時刻を覚えておき、
   * poses に { at, roster } として渡す（襲来中は会議などを止めるので、名簿が変わってもきっかけが消えないように）。
   * 1つ前のターンにもきっかけの喧嘩があった時は起こさない（その襲来の最中か、襲来のあと座っている間で、喧嘩が画面に出ないため。
   * 1つ前だけを見るので、端末で結果が変わらない）。怪獣戦と重なる時も起こさない。
   */
  zombieAt(nowMs, seated, kaijuAt = null) {
    const turn = Math.floor(nowMs / TURN_MS);
    for (const t of [turn, turn - 1]) {
      const sec = this.zombieTrigger(t, this.turnParticipants(t, seated));
      if (sec == null) continue;
      const at = t * TURN_MS + Math.round(sec * 1000);
      if (at > nowMs || nowMs >= this.zombieUntil(at)) continue;
      if (this.zombieTrigger(t - 1, this.turnParticipants(t - 1, seated)) != null) continue;
      if (this.zombieCancelled(at, kaijuAt)) continue;
      return at;
    }
    return null;
  }

  /** 襲来のきっかけになった喧嘩の2人（席ID）。at は zombieAt の結果、seated は気づいた時の名簿 */
  zombieFighters(at, seated) {
    const turn = Math.floor(at / TURN_MS), sec = (at - turn * TURN_MS) / 1000;
    return this.timeline(turn, this.turnParticipants(turn, seated))
      .filter((p) => p.fight && this.zombieFight(p.fight) && Math.abs(p.fight.t0 + FIGHT_S - sec) < 0.001)
      .map((p) => p.seatId).sort((a, b) => a - b);
  }

  /** 襲来が終わったあと、全員が座ったまま次のターンを迎える時刻（この時刻まで、ふだんの散歩や喧嘩をしない） */
  zombieUntil(at) {
    return (Math.floor((at + ZOMBIE.END_S * 1000) / TURN_MS) + 1) * TURN_MS;
  }

  /** 怪獣戦と重なった襲来は取りやめる（怪獣戦を優先する。途中で怪獣ボタンが押された時も、そこで終わる） */
  zombieCancelled(at, kaijuAt) {
    return kaijuAt != null && kaijuAt < this.zombieUntil(at) && at < kaijuEndMs(kaijuAt, teamWins(kaijuAt)) + TURN_MS;
  }

  /** ゾンビが入ってくる、東のロビーの外の点 */
  zombieDoor() {
    this._door ??= this.findFree(...ZOMBIE.DOOR);
    return this._door;
  }

  /** 逃げ場所：扉から行ける通路のうち、扉から遠い順に、家具から離れていて互いに 6 以上離れた点 */
  hideSpots() {
    if (this._hides) return this._hides;
    const door = this.zombieDoor();
    const cand = [];
    for (let y = this.b.y0 + 4; y < this.b.y1 - 4; y += 3) {
      for (let x = this.b.x0 + 4; x < this.b.x1 - 4; x += 3) {
        const p = this.findFree(x, y);
        if (p && dist(p, [x, y]) < 1.5 && this.clear(p[0], p[1], 2)) cand.push(p);
      }
    }
    cand.sort((a, b) => dist(b, door) - dist(a, door) || a[0] - b[0] || a[1] - b[1]);
    const spots = [];
    this._doorRoutes = new Map();         // 扉から各逃げ場所への道（ゾンビが使う）
    for (const p of cand) {
      if (!spots.every((s) => dist(s, p) > 6)) continue;
      const leg = this.route(door, p);
      if (!leg) continue;
      spots.push(p);
      this._doorRoutes.set(p.join(','), leg);
    }
    this._hides = spots;
    return spots;
  }

  /**
   * 襲来が始まった時に出勤していた人の逃げ方と、ゾンビの道。
   * 人：その時の場所から、扉から遠い逃げ場所へ走る → 震えて待つ → つかまると床に倒れる → ゾンビが消えたら起きて自席へ。
   * ゾンビ：扉から1体ずつ入り、扉に近い逃げ場所の人から順に向かう。人数より多い分は、同じ人を周りから囲む。
   * roster は、襲来に気づいた時に画面が使っていた名簿（その時刻の姿を、画面に出ていたとおりに求めるため）。
   * away は、別のオフィスとの行き来の途中だった人の席ID（襲われず、行き来を続ける）。
   */
  zombiePlan(at, seated, roster = seated, away = null) {
    const members = seated.filter((p) => (p.since ?? 0) <= at && this.seats.has(p.id) && p.id !== away);
    const ids = members.map((p) => p.id).sort((a, b) => a - b);
    const key = at + ':' + ids.join(',');
    if (this.zombieCache?.key === key) return this.zombieCache.value;
    const base = this.turnPoses(at, roster);
    const door = this.zombieDoor();
    const spots = this.hideSpots(), seed = at % 1000003;
    const path = (pts) => {
      const cum = [0];
      for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + dist(pts[i - 1], pts[i]));
      return { pts, cum, len: cum.at(-1) };
    };
    const items = [];
    const remaining = ids.filter((id) => this.stands.get(id));
    for (let i = 0; remaining.length; i++) {
      // 扉から遠い逃げ場所から順に、自席がその場所にいちばん近い人を割り当てる（全端末で同じになるよう自席で比べる）。等距離の時は席ID順。
      // 逃げ場所より人が多い時は、同じ場所に2人目以降が寄り添う（少しずらす）。
      const spot0 = spots[i % spots.length], ring = Math.floor(i / spots.length);
      const distance = (id) => dist(this.stands.get(id), spot0);
      const id = remaining.reduce((a, b) => distance(a) <= distance(b) ? a : b);
      remaining.splice(remaining.indexOf(id), 1);
      const angle = ring * 2.4;
      const near = ring ? this.findFree(spot0[0] + Math.cos(angle) * 1.4, spot0[1] + Math.sin(angle) * 1.4) : null;
      const spot = near && dist(near, spot0) < 2 ? near : spot0;
      const seat = this.seats.get(id), stand = this.stands.get(id);
      const initial = base.get(id) ?? { x: seat.x, y: seat.y, yaw: seat.rot, state: 'sit', t: 0, phase: 0 };
      const moving = ['walk', 'idle', 'fight', 'visit'].includes(initial.state);
      const from = [initial.x, initial.y];
      // 椅子やソファから降りかけている時は、その席の出口を通る（最寄りの升目は壁の向こうの場合がある）。
      const onSeat = !moving || dist(from, stand) + dist(from, [seat.x, seat.y]) <= dist([seat.x, seat.y], stand) + 0.01;
      const start = onSeat ? stand : this.findFree(...from) ?? stand;
      const toSpot = this.route(start, spot), back = this.route(spot, stand);
      if (!toSpot || !back) continue;
      const run = path([from, ...toSpot]);
      const ret = path([...back, [seat.x, seat.y]]);
      const t0 = ZOMBIE.ALARM_S + unit(seed, id, 71) * 0.8;
      const runFrom = t0 + (moving ? 0 : (1 - initial.t) * STAND_UP_S);
      const arrive = runFrom + run.len / (RUN_MPS * this.upm);
      items.push({ seatId: id, from, moving, initial, t0, runFrom, arrive, run, ret, spot, caughtAt: null, backFrom: 0, sitFrom: 0 });
    }
    const zombies = [];
    if (items.length) {
      const count = Math.min(ZOMBIE.MAX, Math.max(ZOMBIE.MIN, items.length * 2));
      const order = [...items].sort((a, b) => dist(a.spot, door) - dist(b.spot, door) || a.seatId - b.seatId);
      const speed = ZOMBIE.MPS * this.upm, reachD = ZOMBIE.CATCH_M * this.upm;
      const legs = new Map();
      for (let i = 0; i < count; i++) {
        const target = order[i % order.length], round = Math.floor(i / order.length);
        if (!legs.has(target.seatId)) legs.set(target.seatId, this._doorRoutes.get(target.spot.join(',')) ?? this.route(door, target.spot));
        const leg = legs.get(target.seatId);
        if (!leg) continue;
        // 相手の手前 reachD で止まる。2体目以降は、相手を中心に左右へ回り込んだ位置で止まる。
        const full = path([door, ...leg]);
        const stopAt = this.at(full, Math.max(0, full.len - reachD));
        const angle = round === 0 ? 0 : (round % 2 ? 1 : -1) * (0.9 + 0.55 * Math.floor((round - 1) / 2));
        const [sx, sy] = target.spot, vx = stopAt.x - sx, vy = stopAt.y - sy;
        const pts = [];
        for (let k = 0; k < full.pts.length && full.cum[k] < full.len - reachD; k++) pts.push(full.pts[k]);
        pts.push([stopAt.x, stopAt.y]);
        if (angle) {
          // 回り込む先が家具に掛かる時は、正面から並んで待つ
          const stop = [sx + vx * Math.cos(angle) - vy * Math.sin(angle), sy + vx * Math.sin(angle) + vy * Math.cos(angle)];
          if (this.clear(stop[0], stop[1])) pts.push(stop);
        }
        const walk = path(pts);
        const spawn = i * ZOMBIE.SPAWN_GAP_S;
        const reach = spawn + walk.len / speed;
        zombies.push({ id: i, target: target.seatId, spot: target.spot, path: walk, spawn, reach, lurch: unit(seed, i, 73) });
        // つかまるのは、逃げ場所に着いてから、いちばん早くゾンビが来た時（沈み始める直前までに来なければ逃げ切り）
        const caught = Math.max(reach, target.arrive);
        if (caught < ZOMBIE.SINK_S - 1 && (target.caughtAt == null || caught < target.caughtAt)) target.caughtAt = caught;
      }
    }
    for (const p of items) {
      p.backFrom = ZOMBIE.GONE_S + ZOMBIE.RISE_S + unit(seed, p.seatId, 79) * 1.5;
      p.sitFrom = Math.min(ZOMBIE.END_S - STAND_UP_S - 0.5, p.backFrom + p.ret.len / this.speed);
    }
    const value = { at, items, zombies, door, end: at + ZOMBIE.END_S * 1000 };
    this.zombieCache = { key, value };
    return value;
  }

  /**
   * 襲来中の1人の姿。state: idle（alarm: 気づいて立ち止まる／relieved: 助かった）| walk（panic: 腕を上げて逃げる／relieved: 自席へ戻る）|
   * cower（逃げ場所でしゃがんで震える）| zdown（つかまって床に倒れている。t: 倒れてからの秒）| standup | sitdown | sit。
   * cower と zdown の rise は、ゾンビが消えたあと立ち上がる途中（0〜1）。どれも zombie: true
   */
  zombieMotion(p, sec) {
    const seat = this.seats.get(p.seatId);
    const sit = { x: seat.x, y: seat.y, yaw: seat.rot, state: 'sit', t: 0, phase: 0 };
    const tag = { zombie: true, seatId: p.seatId };
    if (sec < p.t0) {
      // 気づくまで：座っている人と外出中の人はそのまま。歩いていた人は、その場で立ち止まる
      if (!p.moving || p.initial.hidden) return { ...p.initial, ...tag };
      return { x: p.from[0], y: p.from[1], yaw: p.initial.yaw, ...tag, state: 'idle', t: 0, phase: 0, alarm: true };
    }
    if (sec < p.runFrom) return { ...sit, ...tag, state: 'standup', t: 1 - (p.runFrom - sec) / STAND_UP_S };
    if (sec < p.arrive) {
      const d = p.run.len * (sec - p.runFrom) / (p.arrive - p.runFrom);
      return { ...this.at(p.run, d), ...tag, state: 'walk', t: 0, phase: (d / this.stride) * Math.PI, panic: true };
    }
    const [x, y] = p.spot, door = this.zombieDoor();
    const yaw = Math.atan2(door[0] - x, -(door[1] - y));      // 扉の方（ゾンビが来る方）を向く
    if (sec < p.backFrom) {
      const rise = Math.min(1, Math.max(0, (sec - ZOMBIE.GONE_S) / ZOMBIE.RISE_S));
      if (rise >= 1) return { x, y, yaw, ...tag, state: 'idle', t: 0, phase: 0, relieved: true };
      return p.caughtAt != null && sec >= p.caughtAt
        ? { x, y, yaw, ...tag, state: 'zdown', t: sec - p.caughtAt, rise, phase: 0 }
        : { x, y, yaw, ...tag, state: 'cower', t: sec - p.arrive, rise, phase: 0 };
    }
    if (sec < p.sitFrom) {
      const d = p.ret.len * (sec - p.backFrom) / (p.sitFrom - p.backFrom);
      return { ...this.at(p.ret, d), ...tag, state: 'walk', t: 0, phase: (d / this.stride) * Math.PI, relieved: true };
    }
    if (sec < p.sitFrom + STAND_UP_S) return { ...sit, ...tag, state: 'sitdown', t: 1 - (sec - p.sitFrom) / STAND_UP_S };
    return sit;
  }

  /**
   * ゾンビたちの、その時刻の位置（plan.zombies と同じ順。入ってくる前と消えた後は null）。
   * state: walk（phase：すり足の歩みの位相）| attack（相手に着いてから。t：着いてからの秒）。sink：床に沈む度合い（0〜1）
   */
  zombieBodies(plan, sec) {
    const speed = ZOMBIE.MPS * this.upm, stride = ZOMBIE.STRIDE_M * this.upm;
    const sink = Math.min(1, Math.max(0, (sec - ZOMBIE.SINK_S) / (ZOMBIE.GONE_S - ZOMBIE.SINK_S)));
    return plan.zombies.map((z) => {
      if (sec < z.spawn || sec >= ZOMBIE.GONE_S) return null;
      const d = (sec - z.spawn) * speed;
      if (d < z.path.len) {
        return { ...this.at(z.path, d), state: 'walk', phase: (d / stride) * Math.PI, t: sec - z.spawn, sink, id: z.id, lurch: z.lurch };
      }
      const [x, y] = z.path.pts.at(-1);
      return { x, y, yaw: Math.atan2(z.spot[0] - x, -(z.spot[1] - y)), state: 'attack', phase: 0, t: sec - z.reach, sink, id: z.id, lurch: z.lurch };
    });
  }

  /** 道の上の、距離 d の地点と進行方向 */
  at(path, d) {
    const { pts, cum } = path;
    let k = 1;
    while (k < cum.length - 1 && cum[k] < d) k++;
    const seg = cum[k] - cum[k - 1] || 1;
    const f = Math.min(1, Math.max(0, (d - cum[k - 1]) / seg));
    const dx = pts[k][0] - pts[k - 1][0], dy = pts[k][1] - pts[k - 1][1];
    return { x: pts[k - 1][0] + dx * f, y: pts[k - 1][1] + dy * f, yaw: Math.atan2(dx, -dy) };
  }
}
