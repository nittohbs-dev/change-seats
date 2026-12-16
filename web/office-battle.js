// オフィス防衛戦。分身の姿勢と星の杖はすべて、ボタンを押してからの秒数で再現する。
import * as THREE from 'three';
import { KAIJU as K, hash32 } from '/static/office-nav.js';
import { clashPoint } from '/static/office-kaiju.js';

const smooth = (t) => THREE.MathUtils.smoothstep(t, 0, 1);

/** 立ち姿を基準に、杖を構える → 魔法を合わせる → 歓喜／吹き飛ぶ → 立ち直る。 */
export function battlePose(f, pose, k) {
  const { t, seatId, won } = pose;
  const seed = hash32(seatId, 45) / 4294967296;
  const rhythm = t * 5 + seed * 12;
  const charge = smooth((t - K.CHARGE_S) / (K.CLASH_S - K.CHARGE_S));
  const brace = charge * (0.8 + 0.2 * Math.sin(rhythm));
  const after = t - K.IMPACT_S;
  const recover = smooth(t - (K.RETURN_S - 1.25));
  const lift = smooth(after / 0.4);
  f.pelvis.rotation.x = 0.16 * brace;
  f.pelvis.position.y -= 0.05 * k * brace;
  f.L.thigh.rotation.x = -0.36 * brace;
  f.L.knee.rotation.x = 0.48 * brace;
  f.R.thigh.rotation.x = 0.09 * brace;
  f.R.knee.rotation.x = 0.26 * brace;
  f.armR.rotation.set(-1.2 - 0.9 * Math.sin(charge * Math.PI) - 0.5 * brace, 0, 0.43);
  f.armL.rotation.set(-0.4 - 1.1 * brace, 0, -0.38);
  if (after >= 0 && won) {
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
    // 衝撃波で放射状に宙返り。通路の上に落ちて尻もちをつき、席へ戻る前に起き上がる。
    const flight = THREE.MathUtils.clamp((after - 0.25 * seed) / (2.05 + 0.5 * seed), 0, 1);
    const arc = 4 * flight * (1 - flight);
    const fall = smooth(flight * 6);
    const down = smooth((flight - 0.82) / 0.18) * (1 - recover);
    const fan = (pose.x + 5) / 36 + (seed - 0.5) * 0.9;
    f.root.position.x += k * arc * fan * 3;
    f.root.position.z += k * arc * (2.6 + 1.7 * seed);
    f.root.rotation.y += Math.PI * smooth(flight) * (1 - recover);
    f.pelvis.position.y += k * (arc * (4.1 + 2.3 * seed) - 0.69 * down);
    f.pelvis.rotation.set(-2 * Math.PI * flight - 0.3 * down, 0, arc * fan * 1.4);
    f.armL.rotation.set(-2.55 * fall + 2.2 * down, 0, -0.78);
    f.armR.rotation.set(-2.35 * fall + 2.0 * down, 0, 0.74);
    f.L.thigh.rotation.x = -1.2 * arc - 1.28 * down;
    f.R.thigh.rotation.x = 0.52 * arc - 1.28 * down;
    f.L.knee.rotation.x = f.R.knee.rotation.x = arc * 0.85;
    f.lids.visible = down > 0.4;
    f.eyes.visible = !f.lids.visible;
  }
  f.armL.rotation.x *= 1 - recover;
  f.armR.rotation.x *= 1 - recover;
  f.armL.rotation.z *= 1 - recover;
  f.armR.rotation.z *= 1 - recover;
  f.label.position.y = -f.pelvis.position.y + 0.1 * k;
  f.label.visible = won || after < 0 || after > 2.8;
}

function starShape() {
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
