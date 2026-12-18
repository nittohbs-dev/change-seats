import { KOMOREBI_SEATS, TREE_Z } from './komorebi-layout.js';

// 1:1の撮影用。カメラと注視点は Three.js の座標 (x, 高さ, z) を使う。
// 通路から撮るため、満席でも手前の人の頭やパーティションで画面が埋まらない。
const places = [
  [[-2.07, 1.61, 5.48], [0, 1.5, TREE_Z], 54],   // 入口から木とテーブル
  [[2.52, 1.62, 2.58], [5.74, 1.13, 4.91], 49], // カフェのベンチと窓
  [[-3.56, 1.57, .82], [-5.94, 1.21, 4.56], 54], // ガラスブース
  [[1.97, 1.48, -2.51], [-.44, 1.5, -5.52], 49], // 鉢植えを飾った本棚
  [[7.64, 1.74, 2.67], [4.51, 1.1, -.82], 50], // 長机とその奥の木
  [[2.83, 1.46, -2.92], [5.08, 1.09, -5.09], 48], // 窓際のカウンター
  [[-2.84, 1.54, -2.27], [-.1, 1.86, TREE_Z], 53], // 木枠とペンダント灯
  [[-7.42, 1.63, -3.63], [-4.66, 1.04, .07], 53], // ロッカー側の長机
  [[3.36, 1.48, 3.55], [4.29, .88, 4.91], 37], // カフェのマグカップ
];

function treeFrame(angle, pair, side) {
  // 二人の間から見える角度を選び、一人ならモニターを斜めにかわす。
  const aim = pair ? angle + Math.PI / 8 : angle;
  const distance = pair ? 3.55 : 2.99;
  const bearing = aim + (pair ? 0 : side * .345);
  const along = (a, r, h) => [Math.sin(a) * r, h, TREE_Z + Math.cos(a) * r];
  return [along(bearing, distance, pair ? 1.72 : 1.65), along(aim, 1.31, 1.04), pair ? 51 : 46];
}

function deskFrame(s, side) {
  if (s.group === 'window') {
    // 窓と仕切りの内側にレンズを置き、ノートPCの斜め上から見る。
    return [[s.x + side * .61, 1.66, -5.78], [s.x, 1.08, -4.93], 65];
  }
  // 向かいのモニターを避け、隣の席との間から撮る。
  return [[s.x + Math.sin(s.rot) * 1.28, 1.83, -s.y + side * .84], [s.x, 1.04, -s.y], 56];
}

export function composeOfficePhoto({ THREE, photo: { seatId, seats, nowMs, retake = 0 } }) {
  const hour = Math.floor(nowMs / 3600000) + 9;
  const slot = hour + Math.floor(hour / 24) + seatId;
  const other = new Set(seats.filter(s => s.id !== seatId).map(s => s.id));
  const subjects = KOMOREBI_SEATS.filter(s => other.has(s.id));
  const pairs = subjects.filter(s => s.group === 'tree' && other.has(s.id === 108 ? 101 : s.id + 1));
  let frame;
  if (retake === 0 && pairs.length) {
    frame = treeFrame(pairs[slot % pairs.length].rot, true);
  } else if (subjects.length && retake < 2) {
    const s = subjects[(slot + retake) % subjects.length];
    const side = (slot + retake) % 2 ? 1 : -1;
    frame = s.group === 'tree' ? treeFrame(s.rot, false, side) : deskFrame(s, side);
  } else {
    // 9時から17時の毎時でも、毎日同じ時刻でも9か所を巡る。撮り直しは4つ先へ。
    frame = places[(slot + retake * 4) % places.length];
  }
  const [position, target, fov] = frame;
  return { position: new THREE.Vector3(...position), target: new THREE.Vector3(...target), fov };
}
