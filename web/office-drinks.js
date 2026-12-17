import { drinkCount } from './office-work-counts.js';

// 缶の側面とプルタブ付きの蓋を1枚にまとめ、全席で共有する。
function canLabel(THREE) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 512;
  const c = canvas.getContext('2d');
  const rect = (color, ...args) => { c.fillStyle = color; c.fillRect(...args); };
  rect('#d7e2e9', 0, 0, 512, 512);
  rect('#101b40', 0, 12, 512, 314);
  rect('#2ce2df', 0, 18, 512, 10);
  rect('#2ce2df', 0, 302, 512, 13);
  for (const x of [0, 256]) {
    c.save();
    c.translate(x, 0);
    c.beginPath();
    c.moveTo(0, 150); c.lineTo(256, 42); c.lineTo(256, 150); c.lineTo(0, 258);
    c.fillStyle = '#007eaa';
    c.fill();
    c.beginPath();
    c.moveTo(119, 48); c.lineTo(189, 48); c.lineTo(142, 115);
    c.lineTo(187, 115); c.lineTo(80, 229); c.lineTo(111, 149); c.lineTo(67, 149);
    c.closePath();
    c.strokeStyle = '#101b40'; c.lineWidth = 12; c.stroke();
    c.fillStyle = '#ffec29'; c.fill();
    c.textAlign = 'center';
    c.fillStyle = '#ffffff'; c.font = 'italic 900 49px sans-serif'; c.fillText('NBS', 128, 262);
    c.fillStyle = '#55ffff'; c.font = 'bold 21px sans-serif'; c.fillText('ENERGY', 128, 288);
    c.restore();
  }
  function oval(color, y, rx, ry) {
    c.fillStyle = color;
    c.beginPath(); c.ellipse(256, y, rx, ry, 0, 0, Math.PI * 2); c.fill();
  }
  oval('#8193a2', 424, 78, 78);
  oval('#d5dee4', 424, 72, 72);
  oval('#253140', 393, 28, 22);
  oval('#6c7882', 440, 21, 36);
  oval('#fafcff', 437, 19, 35);
  oval('#8193a2', 448, 11, 14);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  return map;
}

function canGeometry(THREE) {
  // 断面を回転させて、缶底と飲み口の縁を少し張り出させる。単位は mm。
  const profile = [[0, 0], [32, 0], [36, 3], [36, 6], [40, 11], [40, 163],
    [35, 172], [35, 175], [37, 176], [37, 180], [34, 180], [34, 177], [0, 177]];
  const geo = new THREE.LatheGeometry(profile.map(([x, y]) => new THREE.Vector2(x, y)), 24);
  const { uv, position } = geo.attributes;
  for (let i = 0; i < uv.count; i++) {
    const j = i % profile.length;
    if (j >= 11) uv.setXY(i, (256 + position.getX(i) * 2.4) / 512, (88 + position.getZ(i) * 2.4) / 512);
    else {
      const y = j < 4 ? 333 : j === 4 ? 326 : j === 5 ? 12 : 6;
      uv.setY(i, 1 - y / 512);
    }
  }
  return geo;
}

export function createDeskDrinks(THREE, k, seats, group) {
  let cans;
  const pose = new THREE.Object3D();
  function update(figures) {
    let total = 0;
    for (const f of figures.values()) if (f.laptop) total += drinkCount(f.completedToday);
    if (!total) {
      if (cans) cans.visible = false;
      return;
    }
    if (!cans || cans.instanceMatrix.count < total) {
      const geometry = cans?.geometry ?? canGeometry(THREE);
      const material = cans?.material ?? new THREE.MeshStandardMaterial({
        map: canLabel(THREE), metalness: 0.32, roughness: 0.34,
      });
      cans?.removeFromParent();
      cans?.dispose();
      cans = new THREE.InstancedMesh(geometry, material, Math.max(total, seats.size * 3));
      cans.castShadow = true;
      group.add(cans);
    }
    cans.visible = true;
    cans.count = 0;
    for (const [id, f] of figures) {
      const n = drinkCount(f.completedToday);
      if (!n || !f.laptop) continue;
      const small = seats.get(id).group === 'L';
      f.laptop.updateMatrix();
      // 長机はPCの隣に3本ずつ。小卓は向かいの画面が傾くので、書類の手前に一列で置く。
      const size = small ? 0.56 : 1;
      pose.scale.setScalar(size * k / 1000);
      for (let i = 0; i < n; i++) {
        const x = small ? -0.29 + (i % 3) * 0.052 : 0.225 + (i % 3) * 0.093;
        const z = small ? -0.132 : 0.045 + (Math.floor(i / 3) % 3 - 1) * 0.094;
        const layer = Math.floor(i / (small ? 3 : 9));
        pose.position.set(x, 0.001 + layer * 0.18 * size, z).multiplyScalar(k);
        pose.rotation.y = Math.PI / 2 + 0.12 * (i % 3 - 1);
        pose.updateMatrix();
        cans.setMatrixAt(cans.count++, pose.matrix.premultiply(f.laptop.matrix));
      }
    }
    cans.instanceMatrix.needsUpdate = true;
    cans.computeBoundingSphere();
  }
  return { update };
}
