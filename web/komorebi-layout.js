// Three.js の床面 (x,z) を、既存の座席データと同じ (x,y) = (x,-z) で保存。
// 内側のベンチを作業席とし、向かいの丸椅子は来客用に空けておく。
export const TREE_Z = .6;
export const DESK_X = 5.52;
export const DESK_Z = -.56;
export const WINDOW_X = [4.55, 6.16];
export const TREE_ANGLES = Array.from({ length: 8 }, (_, i) => i * Math.PI / 4);
const seat = (id, group, x, z, rot) => ({ id, group, type: 'chair', x, y: -z, z: .45, floor: 0, rot });
export const KOMOREBI_SEATS = [
  ...TREE_ANGLES.map((a, i) => seat(101 + i, 'tree', Math.sin(a) * 1.23, TREE_Z + Math.cos(a) * 1.23, a)),
];
for (const side of [-1, 1]) {
  for (const row of [-1, 1]) {
    for (const i of [-1, 0, 1]) {
      KOMOREBI_SEATS.push(seat(101 + KOMOREBI_SEATS.length, 'desk',
        side * DESK_X + row * 1.09, DESK_Z + i * 1.52, -row * Math.PI / 2));
    }
  }
}
for (const side of [-1, 1]) {
  for (const x of WINDOW_X) KOMOREBI_SEATS.push(seat(101 + KOMOREBI_SEATS.length, 'window', side * x, -4.85, Math.PI));
}
