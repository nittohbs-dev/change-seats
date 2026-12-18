// 両オフィス共通の天井高。姫路は分身と同じ座面基準で模型の単位に換算する。
export const CEILING_HEIGHT_M = 3.4;

// office.glb の床を高さ0に合わせた後の座標（長い窓は +Z、西側の窓は -X）。
const left = -55.8, right = 37.6, back = -41.3, front = 25.35;
export function underCeiling({ x, y, z }, unitsPerMeter) {
  return y < CEILING_HEIGHT_M * unitsPerMeter && x > left && x < right && z > back && z < front;
}

// 元の天井に接する壁・柱・窓枠の頂点だけを引き上げ、ドアや腰壁の高さは保つ。
// 俯瞰では元の形に戻し、手前の壁で席が隠れないようにする。
function raisedWalls(THREE, model, height) {
  const walls = [];
  const top = 14.2; // office.glb の壁の天端は床から 14.25〜14.35
  const point = new THREE.Vector3(), bounds = new THREE.Box3();
  for (const wall of model.children) {
    if (!/^(mat_)?wall_/.test(wall.name)) continue;
    wall.traverse(mesh => {
      if (!mesh.isMesh || bounds.setFromObject(mesh).max.y < top) return;
      const original = mesh.geometry, raised = original.clone();
      const inverse = mesh.matrixWorld.clone().invert();
      const source = original.attributes.position;
      // GLBの正規化整数の範囲を超えるため、延長後の座標は浮動小数点で持つ。
      const position = new THREE.BufferAttribute(new Float32Array(source.count * 3), 3);
      for (let i = 0; i < source.count; i++) {
        point.fromBufferAttribute(source, i).applyMatrix4(mesh.matrixWorld);
        if (point.y >= top) point.y = height;
        point.applyMatrix4(inverse);
        position.setXYZ(i, point.x, point.y, point.z);
      }
      raised.setAttribute('position', position);
      raised.computeBoundingBox();
      raised.computeBoundingSphere();
      walls.push({ mesh, original, raised });
    });
  }
  return walls;
}

export function addHimejiCeiling(THREE, scene, model, tables, unitsPerMeter) {
  const height = CEILING_HEIGHT_M * unitsPerMeter;
  const walls = raisedWalls(THREE, model, height);
  const ceiling = new THREE.Group();
  ceiling.name = 'himeji-ceiling';
  scene.add(ceiling);
  const boxes = [], panels = [], dots = [];
  const box = (color, x, drop, z, w, h, d, list = boxes) =>
    list.push({ color, x, y: height - drop, z, w, h, d });
  // 一定の間隔で並ぶ羽根、パネル、吊り具は種類ごとに1回の描画で済ませる。
  function batch(items, geometry, map = null) {
    const material = new THREE.MeshBasicMaterial({ map });
    const mesh = new THREE.InstancedMesh(geometry, material, items.length);
    const mat = new THREE.Matrix4(), tint = new THREE.Color();
    items.forEach(({ x, y, z, w, h, d, color }, i) => {
      mesh.setMatrixAt(i, mat.makeScale(w, h, d).setPosition(x, y, z));
      mesh.setColorAt(i, tint.setHex(color));
    });
    mesh.castShadow = mesh.receiveShadow = false;
    ceiling.add(mesh);
  }
  // 吸音板の小さな孔。端末ごとに模様が変わらないよう、同じ種で作る。
  const grain = new Uint8Array(256 * 256 * 4);
  let seed = 93;
  for (let i = 0; i < grain.length; i += 4) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    grain[i] = grain[i + 1] = grain[i + 2] = 255 - (seed % 41 === 0 ? 45 : seed % 9);
    grain[i + 3] = 255;
  }
  const texture = new THREE.DataTexture(grain, 256, 256);
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.anisotropy = 4;
  texture.needsUpdate = true;

  const cols = 16, rows = 11, w = (right - left) / cols, d = (front - back) / rows;
  const midX = (left + right) / 2, midZ = (front + back) / 2;
  box(0x696967, midX, -.07, midZ, right - left, .12, front - back);
  function luminaire(x, z, vent) {
    // 両端の蛍光灯は銀の反射板の下に細いルーバーを並べ、中央に段付きの吹き出し口を入れる。
    box(0xacaba7, x, .047, z, w - .11, .1, d - .11);
    for (const side of [-1, 1]) {
      const cx = x + side * w * .347;
      box(0x888886, cx, .113, z, 1.61, .05, d - .21);
      box(0xdedcda, cx, .144, z, 1.49, .03, d - .31);
      box(0xf8f3ee, cx, .162, z, .96, .035, d - .39);
      box(0xfffefa, cx, .195, z, .48, .06, d - .46);
      for (const edge of [-1, 1]) box(0xe9e8e5, cx + .785 * edge, .20, z, .058, .21, d - .19);
      for (let j = -7; j <= 7; j++) {
        box(0xcbc9c7, cx, .195, z + j * (d - .34) / 14, 1.54, .18, .035);
        box(0xf5f4ef, cx, .29, z + j * (d - .34) / 14, 1.54, .015, .039);
      }
    }
    if (!vent) return;
    box(0x616265, x, .115, z, 2.18, .04, d - 1.22);
    for (let i = 0; i < 4; i++) {
      const drop = .146 + i * .082, width = 2.05 - i * .39, depth = d - 1.36 - i * .39;
      box(0x414144, x, drop, z, width, .032, depth);
      box(0x797979, x, drop + .024, z, width - .094, .029, depth - .094);
      box(0xb4b2ad, x, drop + .043, z, width - .151, .024, depth - .151);
      box(0xd4d2cc, x, drop + .058, z, width - .215, .018, depth - .215);
    }
  }
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const x = left + w * (c + .5), z = back + d * (r + .5);
    const dark = c < 2 || c > 13 || r === 0 || r >= 9;
    if (!dark && c % 3 === 2 && r % 3 === 2) {
      luminaire(x, z, (c + r) % 2 === 0);
      continue;
    }
    box(dark ? 0x12151e : 0x9b9a96, x, .018, z, w - .048, .083, d - .048);
    box(dark ? 0x20222a : [0xc2c0bb, 0xc4c2be, 0xbfbdba][(c + r * 2) % 3],
      x, .071, z, w - .101, .064, d - .101, panels);
    if (dark && ((r === 9 && c % 3 === 1) || (c === 1 && r % 3 === 1))) {
      box(0x08090c, x, .125, z, .81, .10, .81, dots);
      box(0xfff4dc, x, .182, z, .62, .04, .62, dots);
    }
  }
  // 笠・発光面・吊りボルトを同じ長手方向に並べる。
  function pendant(x, z, length, alongZ) {
    function part(color, drop, span, h, width, offset = 0, list = boxes) {
      if (alongZ) box(color, x, drop, z + offset, width, h, span, list);
      else box(color, x + offset, drop, z, span, h, width, list);
    }
    for (const offset of [-.42 * length, 0, .42 * length]) {
      part(0x373736, .15, .22, .12, .21, offset, dots);
      part(0x535456, .92, .041, 1.66, .041, offset, dots);
      part(0x252529, 1.67, .082, .24, .082, offset, dots);
    }
    part(0x242429, 1.90, length, .33, .51);
    part(0x585657, 1.76, length - .06, .06, .52);
    part(0xffdfbc, 2.13, length - .16, .195, .385);
    part(0xfff1d9, 2.228, length - .2, .018, .354);
    part(0xc8baa7, 2.14, .033, .21, .397);
  }
  // 各天板の中心と長辺に合わせる。座席図の Y 軸は Three.js の -Z 軸。
  for (const { top: [x0, y0, x1, y1] } of tables) {
    const dx = x1 - x0, dy = y1 - y0;
    pendant((x0 + x1) / 2, -(y0 + y1) / 2, Math.max(dx, dy) - .55, dy > dx);
  }
  pendant(9.4, -11.8, 19, false); // ラウンジの小机3台は横並び
  const cube = new THREE.BoxGeometry();
  batch(boxes, cube);
  batch(panels, cube, texture);
  batch(dots, new THREE.CylinderGeometry(.5, .5, 1, 16));
  ceiling.visible = false;
  return camera => {
    const inside = underCeiling(camera.position, unitsPerMeter);
    if (ceiling.visible === inside) return false;
    ceiling.visible = inside;
    for (const { mesh, original, raised } of walls) mesh.geometry = inside ? raised : original;
    return true;
  };
}
