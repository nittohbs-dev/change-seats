// 1:1の写真で確認した立ち位置と注視点。Three.js座標 (X, 高さ, -Y) を使う。
// city は大手前通り・姫路城、window は角の机の奥に広がる市街地。
export const PHOTO_PLACES = [
  { id: 'city', position: [-20.9, 9.53, 18.05], target: [-20.9, 8.58, 25.5], fov: 60 },
  { id: 'cubes', position: [14.2, 9.6, -3.15], target: [30, 6.1, -6.65], fov: 76 },
  { id: 'meeting', position: [16.3, 9.7, -28.55], target: [-8, 5.4, -29], fov: 74 },
  { id: 'nap', position: [-27, 9.8, -26.5], target: [-45, 5, -29], fov: 74 },
  { id: 'aisle', position: [23.1, 9.85, -6], target: [-8, 4, 13.5], fov: 56 },
  { id: 'entry', position: [32, 9.6, -35], target: [18.5, 6.6, -23], fov: 66 },
  { id: 'lounge', position: [-5, 9.8, -3], target: [10, 5.3, -13], fov: 71 },
  { id: 'arch', position: [27.4, 9.7, -29], target: [21.35, 7.1, -11.9], fov: 48 },
  { id: 'window', position: [-39, 9.3, 1.7], target: [-55, 6.2, -6.5], fov: 65 },
];

// 時刻は投稿枠の日本時間。毎時でも翌日の正午でも場所が変わり、再試行で順番がずれない。
export function photoPlan(nowMs, count, retake = 0) {
  const jst = Math.floor(nowMs / 3600000) + 9;
  const day = Math.floor(jst / 24);
  const offset = jst % 24 - 9;
  const style = ['visit', 'place', 'group', 'fight', 'group'];
  // 同じ枠での撮り直しは別の部屋へ。人物を狙う場合も最初とは違う行動を優先する。
  const place = PHOTO_PLACES[(day * 2 + offset + retake * 4 + PHOTO_PLACES.length) % PHOTO_PLACES.length];
  const first = style[(day + offset + 10) % style.length];
  const next = first === 'visit' ? 'fight' : 'visit';
  return { place, style: count === 1 ? 'place' : [first, next, 'place', 'place'][retake] };
}
