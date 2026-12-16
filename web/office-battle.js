// オフィス防衛戦。分身の姿勢と星の杖はすべて、ボタンを押してからの秒数で再現する。
import * as THREE from 'three';
import { KAIJU as K, hash32 } from '/static/office-nav.js';
import { clashPoint } from '/static/office-kaiju.js';

const smooth = (t) => THREE.MathUtils.smoothstep(t, 0, 1);

// 画面の上・左右に散らばる。画角や端末の縦横比に合わせ、手足まで画面の外に出す。
const center = new THREE.Vector3(), inverse = new THREE.Quaternion();
function launch(f, pose, k, camera, after, seed) {
  const spin = (seed * 65536) % 1;
  const delay = 0.14 * seed;
  const duration = K.LAUNCH_S - delay - 0.24 * spin;
  const u = THREE.MathUtils.clamp((after - delay) / duration, 0, 1);
  if (!u) return;

  // 腰を中心に、カメラに近づきながら放物線を描く。途中から見ても同じ位置になる。
  center.copy(f.root.position).add(f.pelvis.position).sub(camera.position)
    .applyQuaternion(inverse.copy(camera.quaternion).conjugate());
  const depth = -center.z * (0.24 + 0.12 * spin);
  const tanX = 1 / camera.projectionMatrix.elements[0], tanY = 1 / camera.projectionMatrix.elements[5];
  const angle = THREE.MathUtils.clamp((pose.x + 6) / 32 + 0.78 * (seed - 0.5), -1, 1) * Math.PI / 2;
  // 斜めに飛ぶ場合にも、少なくとも一方の画面端を分身の半径分だけ越える距離。
  const radius = 1.4 * k;
  const x = Math.SQRT2 * Math.sin(angle) * (depth * tanX + radius * Math.sqrt(1 + tanX * tanX));
  const y = Math.SQRT2 * Math.cos(angle) * (depth * tanY + radius * Math.sqrt(1 + tanY * tanY));
  center.x += (x - center.x) * u;
  center.y += (y - center.y) * u + 4.9 * k * duration * duration * u * (1 - u);
  center.z += (-depth - center.z) * u;
  f.root.position.copy(center).applyQuaternion(camera.quaternion).add(camera.position).sub(f.pelvis.position);

  const spread = smooth(u * 7);
  f.root.rotation.y += Math.PI * (1 + spin) * u;
  f.pelvis.rotation.x -= 2 * Math.PI * (1.25 + spin) * u;
  f.pelvis.rotation.z = -angle * 2.5 * u;
  f.armL.rotation.z -= spread * 0.9;
  f.armR.rotation.z += spread * 0.9;
  f.L.thigh.rotation.x -= spread * 0.8;
  f.R.thigh.rotation.x += spread * 0.42;
  f.L.knee.rotation.x += spread * 0.7;
  f.R.knee.rotation.x += spread * 0.34;
}

/** 決着の瞬間に外れるパーツも、この構えから飛び出す。 */
export function castPose(f, t, seatId, k) {
  const seed = hash32(seatId, 45) / 4294967296;
  const rhythm = t * 5 + seed * 12;
  const charge = smooth((t - K.CHARGE_S) / (K.CLASH_S - K.CHARGE_S));
  const brace = charge * (0.8 + 0.2 * Math.sin(rhythm));
  f.pelvis.rotation.x = 0.16 * brace;
  f.pelvis.position.y -= 0.05 * k * brace;
  f.L.thigh.rotation.x = -0.36 * brace;
  f.L.knee.rotation.x = 0.48 * brace;
  f.R.thigh.rotation.x = 0.09 * brace;
  f.R.knee.rotation.x = 0.26 * brace;
  f.armR.rotation.set(-1.2 - 0.9 * Math.sin(charge * Math.PI) - 0.5 * brace, 0, 0.43);
  f.armL.rotation.set(-0.4 - 1.1 * brace, 0, -0.38);
  return seed;
}

/** 立ち姿を基準に、杖を構える → 魔法を合わせる → 勝てば万歳、負ければ画面外へ。 */
export function battlePose(f, pose, k, camera, reducedMotion) {
  const { t, seatId, won } = pose;
  const seed = castPose(f, t, seatId, k);
  const after = t - K.IMPACT_S;
  const recover = smooth(t - (K.RETURN_S - 1.25));
  if (after >= 0 && won) {
    const rhythm = t * 5 + seed * 12;
    const lift = smooth(after / 0.4);
    const cheer = lift * (1 - recover);
    const jump = Math.max(0, Math.sin(rhythm * 1.52));
    f.pelvis.position.y += k * cheer * (0.08 + 0.35 * jump);
    f.pelvis.rotation.x *= 1 - cheer;
    f.pelvis.rotation.z = 0.14 * cheer * Math.sin(rhythm);
    f.armR.rotation.x -= cheer * (1.05 + jump * 0.25);
    f.armL.rotation.x -= cheer * (1.24 + jump * 0.32);
    // 振り返ってみんなで万歳。
    f.root.rotation.y += Math.PI * smooth(after / 0.85) * (1 - recover);
  } else if (after >= 0) {
    f.label.visible = false;
    if (reducedMotion || after >= K.LAUNCH_S) f.root.visible = false;
    else launch(f, pose, k, camera, after, seed);
    return;
  }
  f.armL.rotation.x *= 1 - recover;
  f.armR.rotation.x *= 1 - recover;
  f.armL.rotation.z *= 1 - recover;
  f.armR.rotation.z *= 1 - recover;
  f.label.position.y = -f.pelvis.position.y + 0.1 * k;
  f.label.visible = true;
}

export function starShape() {
  const shape = new THREE.Shape();
  for (let i = 0; i < 10; i++) {
    const a = Math.PI / 2 + i * Math.PI / 5, r = i % 2 ? 0.48 : 1;
    const x = r * Math.cos(a), y = r * Math.sin(a);
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  shape.closePath();
  return new THREE.ExtrudeGeometry(shape, { depth: 0.18, bevelEnabled: false }).translate(0, 0, -0.09);
}

/** 人数にかかわらず、杖・星・光の流れを部品ごとにまとめて描画する。 */
export function createStarMagic(scene, capacity, k) {
  const group = new THREE.Group();
  scene.add(group);
  const draw = (geometry, color, n = capacity, opacity = 1) => {
    const material = new THREE.MeshBasicMaterial({ color, transparent: opacity < 1, opacity, depthWrite: opacity === 1 });
    const mesh = new THREE.InstancedMesh(geometry, material, n);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    group.add(mesh);
    return mesh;
  };
  const rod = new THREE.CylinderGeometry(1, 1, 1, 8);
  const star = starShape();
  const staff = draw(rod, 0x382773);
  const rim = draw(star, 0xd37314);
  const gold = draw(star, 0xffe653);
  const halo = draw(new THREE.TorusGeometry(1, 0.055, 6, 24), 0xffed89);
  const core = draw(rod, 0x49edff);
  const haze = draw(rod, 0x078df5, capacity, 0.32);
  const sparks = draw(star, 0xfff6ac, capacity * 2);
  const matrix = new THREE.Matrix4(), rotation = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0), front = new THREE.Vector3(0, 0, 1);
  const hand = new THREE.Vector3(), tip = new THREE.Vector3(), base = new THREE.Vector3();
  const point = new THREE.Vector3(), scale = new THREE.Vector3(), axis = new THREE.Vector3();
  const center = new THREE.Vector3(), target = new THREE.Vector3(), end = new THREE.Vector3();
  function place(mesh, at, x, y = x, z = x) {
    mesh.setMatrixAt(mesh.count++, matrix.compose(at, rotation, scale.set(x, y, z)));
  }
  function line(mesh, from, to, width) {
    axis.subVectors(to, from);
    const length = axis.length();
    if (length < 0.001) return;
    rotation.setFromUnitVectors(up, axis.normalize());
    place(mesh, center.lerpVectors(from, to, 0.5), width, length, width);
  }
  // scene.onBeforeRender で更新直後の手の位置を読み、杖を追従させる。
  return function sync(figures, t, won, camera) {
    group.visible = t != null && t >= 0 && t < (won ? K.RETURN_S - 0.5 : K.IMPACT_S);
    if (!group.visible) return;
    for (const mesh of group.children) mesh.count = 0;
    clashPoint(target, t, won, k);
    const casting = t >= K.CHARGE_S && t < K.IMPACT_S;
    const power = smooth((t - K.CHARGE_S) / (K.CLASH_S - K.CHARGE_S));
    for (const [id, f] of figures) {
      if (!f.battling) continue;
      hand.set(0, -0.54 * k, 0).applyMatrix4(f.armR.matrixWorld);
      const lean = 0.16 + 0.53 * power * (1 - smooth(t - K.IMPACT_S));
      axis.set(0.18, 1, lean).normalize().applyQuaternion(f.root.quaternion);
      base.copy(hand).addScaledVector(axis, -0.21 * k);
      tip.copy(hand).addScaledVector(axis, 0.77 * k);
      line(staff, base, tip, 0.043 * k);
      const size = (0.24 + 0.025 * Math.sin(t * 6 + id)) * k;
      rotation.setFromAxisAngle(front, 0.24 * Math.sin(t * 3 + id)).premultiply(camera.quaternion);
      place(rim, tip, size * 1.22, size * 1.22, size * 0.5);
      place(gold, tip, size);
      place(halo, tip, size * 1.37);
      if (!casting) continue;
      const progress = smooth((t - K.CHARGE_S - (id % 4) * 0.19) / 2.3);
      if (!progress) continue;
      end.lerpVectors(tip, target, progress);
      line(core, tip, end, k * 0.023);
      line(haze, tip, end, k * 0.064);
      for (let i = 0; i < 2; i++) {
        const u = (t * 0.82 + id * 0.23 + i * 0.5) % 1;
        point.lerpVectors(tip, end, u);
        rotation.setFromAxisAngle(front, t * 6 + id).premultiply(camera.quaternion);
        place(sparks, point, k * 0.13 * Math.sin(Math.PI * u));
      }
    }
    for (const mesh of group.children) {
      mesh.visible = mesh.count > 0;
      if (mesh.visible) mesh.instanceMatrix.needsUpdate = true;
    }
  };
}
