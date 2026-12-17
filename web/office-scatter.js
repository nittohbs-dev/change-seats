// 敗北時だけ、参戦者の一部を5パーツの玩具として描く。元の分身の関節や服には触れない。
import * as THREE from 'three';
import { KAIJU as K, hash32 } from '/static/office-nav.js';
import { castPose, starShape } from '/static/office-battle.js';

const TAU = Math.PI * 2;
const smooth = (t) => THREE.MathUtils.smoothstep(t, 0, 1);
const up = new THREE.Vector3(0, 1, 0);
const center = new THREE.Vector3(K.X - 3, 0, 1);

// 各パーツの重心を回転軸に移し、構えていた場所・向きから放物線を描いて跳ねる。
function detach(group, node, k, offset, to, yaw, random, floorHeight) {
  let tilt = -1.31;
  const height = (d) => floorHeight(to.x + Math.sin(yaw) * d, to.z + Math.cos(yaw) * d);
  if (offset < 0) {
    // 手足は両端を床の段差に合わせて傾ける。
    const d = -0.69 * k * offset;
    const a = height(-d), b = height(d);
    tilt = -Math.PI / 2 + Math.atan2(a - b, 2 * d);
    to.y += Math.max(height(0), (a + b) / 2);
  } else to.y += height(0);
  const pivot = new THREE.Group();
  const from = node.localToWorld(new THREE.Vector3(0, offset * k, 0));
  const start = node.getWorldQuaternion(new THREE.Quaternion());
  const end = new THREE.Quaternion().setFromEuler(new THREE.Euler(tilt, yaw, 0, 'YXZ'));
  node.position.set(0, -offset * k, 0);
  node.quaternion.identity();
  pivot.add(node);
  group.add(pivot);

  const duration = 1.65 + random() * 0.44;
  const spin = (random() < 0.5 ? -1 : 1) * TAU * (random() < 0.5 ? 1 : 2);
  const axis = new THREE.Vector3(1, random() - 0.5, random() - 0.5).normalize();
  return (t) => {
    const u = Math.min(t / duration, 1);
    const bounce = THREE.MathUtils.clamp((t - duration) / 0.54, 0, 1);
    const hop = bounce * (1 - bounce);
    const travel = 0.92 * u + 0.08 * bounce;
    pivot.position.lerpVectors(from, to, travel);
    pivot.position.y = THREE.MathUtils.lerp(from.y, to.y, u) +
      4.9 * k * (duration ** 2 * u * (1 - u) + 0.54 ** 2 * hop);
    pivot.quaternion.slerpQuaternions(start, end, u);
    pivot.rotateOnAxis(axis, spin * u + hop * 1.6);
  };
}

export function createScatter(avatars, k, floorHeight) {
  const root = new THREE.Group(), toys = new Map();
  root.name = 'scattered-avatars';
  const ring = new THREE.TorusGeometry(0.49 * k, 0.009 * k, 5, 40);
  const star = starShape();
  const gold = new THREE.MeshBasicMaterial({ color: 0xffba24 });
  const yellow = new THREE.MeshBasicMaterial({ color: 0xffe65c });
  let at = null, lastTime = -1, roster = null, slots = 0;

  function start(kaijuAt, nav, seated, figures) {
    clear();
    at = kaijuAt;
    const { items, scatteredSeatIds: ids } = nav.kaijuPlan(at, seated);
    slots = ids.length;    // 途中で退席があっても残りの人の位置と画角を保つ。
    ids.forEach((id, i) => {
      const person = figures.get(id);
      const pose = nav.kaijuMotion(items.find((p) => p.seatId === id), K.IMPACT_S);
      const f = avatars.make(person.costume, person.character, person.crowned);
      f.root.position.set(pose.x, 0, -pose.y);
      f.root.rotation.y = pose.yaw;
      f.pelvis.position.y = 0.93 * k;
      castPose(f, K.IMPACT_S, id, k);
      const bendL = f.L.knee.rotation.x, bendR = f.R.knee.rotation.x;
      const group = new THREE.Group();
      root.add(group);

      // 破片の少ない床の中央に、人数に合わせて重ならないように着地する。
      let key = 0;
      const random = () => hash32(at, id, ++key, 73) / 4294967296;
      const x = ids.length === 1 || (ids.length === 3 && i === 2) ? 0 : i % 2 ? 1.44 : -1.44;
      const z = ids.length < 3 ? 0 : i < 2 ? -1.45 : 1.2;
      const landing = center.clone().add(new THREE.Vector3(x, 0, z).multiplyScalar(k));
      const facing = -0.26 + (random() - 0.5) * 0.86;
      const position = (dx, dy, dz) => new THREE.Vector3(dx, dy, dz).multiplyScalar(k)
        .applyAxisAngle(up, facing).add(landing);
      const pieces = [];
      for (const side of [-1, 1]) {
        const arm = side < 0 ? f.armL : f.armR;
        const leg = side < 0 ? f.L : f.R;
        pieces.push(detach(group, arm, k, -0.27, position(side * (0.83 + random() * 0.16), 0.05, random() * 0.44 - 0.35),
          facing + random() * Math.PI, random, floorHeight));
        pieces.push(detach(group, leg.thigh, k, -0.46, position(side * (0.49 + random() * 0.19), 0.08, 0.95 + random() * 0.18),
          facing + side * (0.2 + random() * 0.77), random, floorHeight));
      }
      pieces.push(detach(group, f.pelvis, k, 0.36, position(0, 0.31, 0), facing, random, floorHeight));

      // 怪獣と同じく、目を回した頭の上に星が回る。
      const dizzy = new THREE.Mesh(ring, gold);
      dizzy.position.copy(position(0, 0.91, -0.63));
      dizzy.rotation.set(0.18, facing, 0, 'YXZ');
      for (let j = 0; j < 3; j++) {
        const s = new THREE.Mesh(star, yellow);
        s.scale.setScalar(0.115 * k);
        s.rotation.x = -1.31;
        dizzy.add(s);
      }
      group.add(dizzy);
      toys.set(id, { group, animate(t) {
        for (const move of pieces) move(t);
        const bend = 1 - smooth(t / 0.6);
        f.L.knee.rotation.x = bendL * bend;
        f.R.knee.rotation.x = bendR * bend;
        f.eyes.visible = t < 1.8;
        f.lids.visible = !f.eyes.visible;
        dizzy.children.forEach((s, j) => {
          const a = t * 3 + i + j * TAU / 3;
          s.position.set(Math.cos(a) * k * 0.49, Math.sin(a) * k * 0.49, 0);
          s.rotation.z = a;
        });
        dizzy.scale.setScalar(smooth((t - 2.3) / 0.55));
        dizzy.visible = t > 2.3;
      } });
    });
  }

  function update(elapsed, reducedMotion, seated) {
    // 退席した人のパーツだけ消し、吹き飛んだ人の中から引き直さない。
    if (seated !== roster) {
      roster = seated;
      for (const [id, toy] of toys) {
        if (!seated.some((s) => s.id === id && s.since <= at)) {
          toy.group.removeFromParent();
          toys.delete(id);
        }
      }
    }
    const t = reducedMotion ? 7 : Math.min(elapsed, 7);
    if (t === lastTime) return;
    lastTime = t;
    for (const toy of toys.values()) toy.animate(t);
  }

  function clear() {
    at = roster = null;
    lastTime = -1;
    toys.clear();
    root.clear();
  }

  function view(aspect) {
    const target = center.clone().add(new THREE.Vector3(-0.1, 0.2, 0.51).multiplyScalar(k));
    const distance = k * Math.max(slots > 2 ? 9.5 : 6, (slots === 1 ? 4.8 : 8.6) / aspect);
    const position = new THREE.Vector3(-0.15, 1.35, 0.82).setLength(distance).add(target);
    return { target, position };
  }

  return { root, toys, get at() { return at; }, start, update, clear, view };
}
