// 敗北時の一時的な廃墟。元の模型はそのまま残し、部品ごとに衝撃波が届いたら破片と入れ替える。
import * as THREE from 'three';
import { hash32, KAIJU as K } from '/static/office-nav.js';

const TAU = 2 * Math.PI;
const smooth = (x) => THREE.MathUtils.smoothstep(x, 0, 1);

export function createCollapse(model, floor, k) {
  const debris = new THREE.Group();
  debris.name = 'office-rubble';
  const surface = new THREE.Box3().setFromObject(floor);
  const center = surface.getCenter(new THREE.Vector3());
  const span = surface.getSize(new THREE.Vector3());
  const hitX = K.X - 1, hitZ = 5;  // 決着時の光の玉の真下
  let key = 0;
  const random = () => hash32(814, ++key) / 4294967296;
  const angle = () => TAU * random();
  const props = [], parts = [];
  const matrix = new THREE.Object3D();

  // 机や椅子は板材、壁は角の欠けた塊、窓は水色の破片にする。
  const chunk = new THREE.IcosahedronGeometry(0.58, 0);
  const pos = chunk.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    pos.setXYZ(i, x + y * 0.31, y, z - x * 0.23);
  }
  chunk.computeVertexNormals();
  const groups = [new THREE.BoxGeometry(), chunk].map((geo) => ({ geo, count: 0 }));
  function fragment(type, color, x, y, z, width, height, depth, delay, slab = false) {
    const dx = x - hitX, dz = z - hitZ;
    const dist = Math.hypot(dx, dz), dir = Math.atan2(dz, dx) + (random() - 0.5) * 1.5;
    const distance = slab ? 0.3 + random() * 2.1 : (1.4 + random() * 3.8) * k * (1 - Math.min(dist / 106, 0.6));
    const lift = slab ? 0.6 + random() * 2.7 : k * (0.85 + random() ** 2 * 4.1);
    const speed = Math.sqrt(2 * lift * 9.8 * k);
    const tilt = slab ? 0.17 : 0.74;
    const group = groups[type];
    parts.push({
      group, index: group.count++, color: color.clone().multiplyScalar(0.68 + random() * 0.43),
      x, y, z, delay, width, height, depth,
      dx: distance * Math.cos(dir), dz: distance * Math.sin(dir),
      rx: (random() - 0.5) * tilt, ry: slab ? (random() - 0.5) * 0.13 : angle(), rz: (random() - 0.5) * tilt,
      spin: slab ? 0 : (random() < 0.5 ? -1 : 1) * TAU * (1 + Math.floor(random() * 2)),
      land: slab ? -0.48 + random() * 0.4 : height * 0.46 + random() * 0.52,
      duration: (speed + Math.sqrt(speed * speed + 2 * 9.8 * k * Math.max(y, 0))) / (9.8 * k),
      speed,
    });
  }

  // 裂けた床板。衝突点は黒くへこみ、飛び散った壁や家具の下にひび割れが残る。
  const deck = new THREE.Mesh(new THREE.BoxGeometry(span.x, 0.8, span.z),
    new THREE.MeshStandardMaterial({ color: 0x514741, roughness: 1 }));
  deck.position.set(center.x, -1.17, center.z);
  deck.receiveShadow = true;
  debris.add(deck);
  const nx = Math.ceil(span.x / k), nz = Math.ceil(span.z / k);
  const w = span.x / nx, d = span.z / nz;
  for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
    const x = surface.min.x + w * (i + 0.5), z = surface.min.z + d * (j + 0.5);
    const dist = Math.hypot(x - hitX, z - hitZ);
    const color = new THREE.Color(0x443934).lerp(new THREE.Color(0xbdb6b0), smooth(dist / (k * 3.8)));
    fragment(0, color, x, -0.4, z, w * 0.97, 0.8, d * 0.97, dist / 142, true);
  }

  // パーツの着地点に一番近い床板の上面。板が着地した後の傾きと段差を使う。
  const slabs = parts.slice();
  const normal = new THREE.Vector3();
  function floorHeight(x, z) {
    let nearest = Infinity, top = 0;
    for (const p of slabs) {
      const dx = x - p.x - p.dx, dz = z - p.z - p.dz;
      const distance = dx * dx + dz * dz;
      if (distance >= nearest) continue;
      nearest = distance;
      normal.set(0, 1, 0).applyEuler(matrix.rotation.set(p.rx, p.ry, p.rz));
      top = p.land + (p.height / 2 - normal.x * dx - normal.z * dz) / normal.y;
    }
    return top;
  }

  for (const object of model.children) {
    if (object === floor || !object.visible) continue;
    const bounds = new THREE.Box3().setFromObject(object);
    if (bounds.isEmpty()) continue;
    const at = bounds.getCenter(new THREE.Vector3()), size = bounds.getSize(new THREE.Vector3());
    const delay = Math.hypot(at.x - hitX, at.z - hitZ) / 142;
    props.push({ object, delay });
    const colors = [];
    object.traverse((o) => {
      if (o.isMesh) colors.push(o.material.transparent ? new THREE.Color(0x97cedf) : o.material.color);
    });
    if (!colors.length) continue;
    const wall = object.name.includes('wall'), chair = object.name.includes('chair');
    const length = Math.max(size.x, size.z), breadth = Math.min(size.x, size.z);
    const cols = Math.max(1, Math.ceil(length / (k * 0.94)));
    const rows = Math.max(1, Math.ceil(size.y / (k * 0.76)));
    const count = wall ? cols * rows * 2 : chair ? 5 : Math.max(2, cols * rows);
    for (let i = 0; i < count; i++) {
      const color = colors[i % colors.length];
      const a = ((i % cols + random()) / cols - 0.5) * length;
      const b = (random() - 0.5) * breadth;
      const altitude = bounds.min.y + ((Math.floor(i / cols) % rows + random()) / rows) * size.y;
      const plank = !wall && (chair || random() > 0.24);
      const len = (0.46 + random() * 0.68) * Math.max(length / cols, size.y / rows, 0.85);
      const wide = plank ? (0.14 + random() * 0.63) * Math.min(len, breadth + 0.3) : len * (0.32 + random() * 0.56);
      fragment(plank ? 0 : 1, color, at.x + (size.x > size.z ? a : b), altitude,
        at.z + (size.x > size.z ? b : a), len, plank ? 0.3 : 0.45 + random() * 1.17, wide, delay);
    }
  }
  // 細かい木片や紙も、同じ2種類の形にまとめて描く。
  const chips = [0xfbf8ea, 0x65574f, 0xd4ad7d, 0x414044, 0xd6d2c5].map((c) => new THREE.Color(c));
  for (let i = 0; i < 260; i++) {
    const x = center.x + span.x * (random() - 0.5), z = center.z + span.z * (random() - 0.5);
    const paper = i % chips.length === 0;
    fragment(paper ? 0 : 1, chips[i % chips.length], x, random() * 4, z,
      paper ? 1.8 : 0.4 + random() * 1.7, paper ? 0.045 : 0.6, paper ? 1.26 : 0.85, Math.hypot(x - hitX, z - hitZ) / 142);
  }
  const material = new THREE.MeshStandardMaterial({ roughness: 0.92 });
  for (const g of groups) {
    const mesh = g.mesh = new THREE.InstancedMesh(g.geo, material, g.count);
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    debris.add(mesh);
  }
  for (const p of parts) p.group.mesh.setColorAt(p.index, p.color);

  // 光の輪の後ろを砂煙が追いかける。
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.925, 1, 80),
    new THREE.MeshBasicMaterial({ color: 0xffe8af, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
  ring.rotation.x = -Math.PI / 2;
  ring.position.set(hitX, 1.7, hitZ);
  const dust = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 9, 6),
    new THREE.MeshBasicMaterial({ color: 0xe6d3b6, transparent: true, depthWrite: false }), 56);
  dust.frustumCulled = false;
  const clouds = Array.from({ length: dust.count }, () => ({
    angle: angle(), speed: 10 + random() * 23, delay: random() * 0.55, size: 3 + random() * 8,
  }));
  debris.add(ring, dust);
  let lastTime = -1;
  function update(elapsed, reducedMotion) {
    const t = reducedMotion ? 5 : Math.min(elapsed, 5);
    if (lastTime === t) return;
    lastTime = t;
    floor.visible = false;
    for (const p of props) p.object.visible = t < p.delay;
    model.visible = t < 0.7;
    for (const p of parts) {
      const age = t - p.delay;
      const u = THREE.MathUtils.clamp(age / p.duration, 0, 1), arc = u * (1 - u);
      const bounce = Math.max(0, (age - p.duration) / 0.36);
      const hop = bounce < 1 ? 2.6 * bounce * (1 - bounce) : 0;
      matrix.position.set(p.x + p.dx * u, p.y * (1 - u) + p.land * u + p.speed * p.duration * arc + hop, p.z + p.dz * u);
      matrix.rotation.set(p.spin * u + p.rx * u, p.ry * u, p.rz * u + 3 * arc);
      if (age < 0 && p.y > 0) matrix.scale.setScalar(0);
      else matrix.scale.set(p.width, p.height, p.depth);
      matrix.updateMatrix();
      p.group.mesh.setMatrixAt(p.index, matrix.matrix);
    }
    for (const g of groups) g.mesh.instanceMatrix.needsUpdate = true;
    ring.visible = t < 0.62;
    ring.scale.setScalar(1 + t * 142);
    ring.material.opacity = 1 - smooth(t / 0.62);
    dust.visible = t < 4.6;
    if (!dust.visible) return;
    dust.material.opacity = 0.33 * (1 - smooth(t / 4.6));
    clouds.forEach((p, i) => {
      const u = Math.max(0, t - p.delay), r = p.speed * (1 - Math.exp(-1.7 * u));
      const size = p.size * smooth(u / 0.65);
      matrix.position.set(hitX + r * Math.cos(p.angle), 0.9 + 2.7 * u, hitZ + r * Math.sin(p.angle));
      matrix.rotation.set(0, 0, 0);
      matrix.scale.set(size, size * 0.74, size);
      matrix.updateMatrix();
      dust.setMatrixAt(i, matrix.matrix);
    });
    dust.instanceMatrix.needsUpdate = true;
  }
  function restore() {
    lastTime = -1;
    debris.removeFromParent();
    model.visible = floor.visible = true;
    for (const p of props) p.object.visible = true;
  }
  return { debris, update, restore, floorHeight };
}
