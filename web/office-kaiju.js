// オリジナル怪獣「モリザウルス」と、みんなの星の魔法がぶつかる演出。
// 途中から見ても同じ場面になるように、開始からの秒数と勝敗だけで姿を決める。
import * as THREE from 'three';
import { KAIJU as K } from '/static/office-nav.js';

const SCALE = 0.85;              // 頭のてっぺんまで約 8.5 m
const DROP = 3;                  // 地面に沈める深さ（m）
const TAU = Math.PI * 2;
const COLORS = { body: 0x5aa85f, belly: 0xcfe8a8, plate: 0x8fd36b, brow: 0x2f5e33, claw: 0xfaf6ea, pink: 0xff3eaa };
function ease(t) {
  const x = Math.max(0, Math.min(1, t));
  return x * x * (3 - 2 * x);
}

/** 両チームの魔法の合流点（Three.js 座標）。決着すると、負けた側に向かって一気に動く。 */
export function clashPoint(target, t, won, k) {
  const u = (t - K.CLASH_S) / (K.DECIDE_S - K.CLASH_S);
  const swing = u > 0 && u < 1 ? Math.sin(Math.PI * u) : 0;
  const hit = ease((t - K.DECIDE_S) / (K.IMPACT_S - K.DECIDE_S));
  return target.set(
    K.X + 1.8 * swing * Math.sin(4 * t) - (won ? 0 : hit),
    k * (3.4 + 0.3 * swing * Math.cos(3 * t) - hit * (won ? 0.45 : 2.4)),
    -26 + 8 * swing * Math.sin(2.6 * t) + hit * (won ? 26 - K.Y + 2.8 * k : 31),
  );
}

export function createKaiju({ scene, k }) {
  // 最初の対戦でだけ作る。ふだんは Scene から外しておく。家具や座席には触れない。
  let monster, magic;
  const group = new THREE.Group();
  function update(t, won) {
    if (t == null || t < 0 || t >= K.HIDE_S) {
      if (group.parent) group.removeFromParent();
      return 0;
    }
    if (!monster) {
      monster = makeMonster();
      monster.root.scale.setScalar(SCALE * k);
      group.add(monster.root);
      magic = makeMagic(group, k);
    }
    if (!group.parent) scene.add(group);
    poseMonster(monster, t, won, k);
    magic(t, won, monster.mouthGlow);
    const impact = t - K.IMPACT_S;
    if (impact >= 0) return 0.62 * (1 - ease(impact / 0.7));
    if (t < K.RISE_S) return 0.24 * Math.sin(Math.PI * t / K.RISE_S);
    return t >= K.CLASH_S ? 0.09 : 0;
  }
  return { update };
}

function poseMonster(mon, t, won, k) {
  const rise = ease(t / K.RISE_S);
  const roar = Math.sin(Math.PI * ease((t - K.RISE_S) / 3));
  const charge = ease((t - K.CHARGE_S) / (K.CLASH_S - K.CHARGE_S));
  const elapsed = t - K.IMPACT_S;
  const hit = ease(elapsed / 0.46);
  const sink = ease((t - K.HIDE_S + 2.8) / 2.8);
  const stagger = won ? hit * Math.exp(-Math.max(0, elapsed - 0.46) * 1.8) : 0;
  const laugh = won ? 0 : hit * (0.5 + 0.5 * Math.sin(elapsed * 11));
  const push = charge * (1 - hit);
  // 押し合い → 大きくのけぞって目を回す、または両手を上げて高笑い → 退場。
  mon.root.position.set(K.X, k * (-DROP - 7 * (1 - rise) - 9 * sink + 0.45 * laugh + 0.7 * stagger), -K.Y - k * stagger);
  mon.root.rotation.set(-0.16 * stagger, 0, 0.03 * Math.sin(t * 1.3) + (won ? 0.18 * hit * Math.sin(elapsed * 4) : 0));
  mon.body.scale.y = 1 + Math.sin(t * 2.2) * 0.015 - 0.07 * stagger;
  mon.head.rotation.set(
    -0.42 * roar - 0.3 * stagger - 0.32 * laugh + (won ? 0.25 * hit : 0) + 0.055 * Math.sin(t * 3),
    (1 - push) * Math.sin(t * 1.5) * 0.19, 0,
  );
  mon.jaw.rotation.x = 0.07 + 0.64 * roar + 0.49 * push + 0.5 * stagger + 0.62 * laugh;
  const arms = -0.68 - 0.65 * roar - 0.56 * push - 1.1 * stagger - (won ? 0 : 1.45 * hit + 0.4 * laugh);
  mon.armL.rotation.x = arms + Math.sin(t * 4) * 0.14;
  mon.armR.rotation.x = arms - Math.sin(t * 4) * 0.14;
  mon.mouthGlow.visible = charge > 0 && elapsed < 0;
  mon.mouthGlow.scale.setScalar(charge * (1.16 + 0.1 * Math.sin(t * 17)));
  mon.pupils.visible = elapsed < 0;
  mon.crosses.visible = mon.dizzy.visible = elapsed >= 0 && won;
  mon.smiles.visible = elapsed >= 0 && !won;
  if (mon.dizzy.visible) {
    mon.stars.forEach((star, i) => {
      const angle = 3.8 * elapsed + TAU * i / mon.stars.length;
      star.position.set(2.1 * Math.cos(angle), 0, 2.1 * Math.sin(angle));
      star.rotation.z = -angle;
    });
  }
}

/** ピンクの魔力、せめぎ合う光の玉、決着の時にはじける光。全員分の星の魔法は別に描く。 */
function makeMagic(group, k) {
  const pink = COLORS.pink;
  const basic = (color) => new THREE.MeshBasicMaterial({ color });
  const glow = (color, opacity) => new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false });
  const sphere = new THREE.SphereGeometry(1, 16, 12);
  const beam = new THREE.Group();
  const tube = (radius) => new THREE.CylinderGeometry(radius, radius, 1, 10, 1, true).translate(0, 0.5, 0).rotateX(Math.PI / 2);
  beam.add(new THREE.Mesh(tube(0.48), basic(0xffdfef)), new THREE.Mesh(tube(1.12), glow(pink, 0.73)));
  const orb = new THREE.Group();
  const shell = new THREE.Mesh(sphere, glow(pink, 0.46));
  shell.scale.setScalar(1.4);
  orb.add(new THREE.Mesh(sphere, basic(0xfffde2)), shell);
  const hoops = new THREE.TorusGeometry(1.55, 0.082, 6, 36);
  for (const sign of [-1, 1]) {
    const ring = new THREE.Mesh(hoops, basic(sign < 0 ? 0xffbd35 : pink));
    ring.rotation.x = sign * 0.91;
    orb.add(ring);
  }
  const flash = new THREE.Mesh(sphere, glow(0xffefbb, 0.7));
  const sparks = new THREE.InstancedMesh(new THREE.OctahedronGeometry(), basic(0xffffff), 36);
  sparks.frustumCulled = false;
  sparks.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  const spark = new THREE.Object3D();
  const directions = [];
  for (let i = 0; i < sparks.count; i++) {
    const angle = i * 2.4;
    directions.push(new THREE.Vector3(Math.cos(angle), Math.sin(1.7 * i) * 0.58, Math.sin(angle)).multiplyScalar(k * (1.5 + i % 5 * 0.47)));
    sparks.setColorAt(i, new THREE.Color([0xffb500, 0xffffff, pink][i % 3]));
  }
  group.add(beam, orb, flash, sparks);
  return (t, won, mouth) => {
    const dt = t - K.IMPACT_S;
    const target = clashPoint(orb.position, t, won, k);
    beam.visible = t >= K.CLASH_S && dt < 0;
    if (beam.visible) {
      mouth.getWorldPosition(beam.position);
      beam.lookAt(target);
      const width = 1 + 0.14 * Math.sin(t * 23);
      beam.scale.set(width, width, beam.position.distanceTo(target));
    }
    orb.visible = t > K.CHARGE_S && dt < 0;
    if (orb.visible) {
      const charge = ease((t - K.CHARGE_S) / (K.CLASH_S - K.CHARGE_S));
      orb.scale.setScalar(k * charge * (0.5 + 0.06 * Math.sin(t * 10)));
      orb.rotation.set(0.2, t * 2, t * 3.5);
    }
    flash.visible = dt >= 0 && dt < 0.52;
    if (flash.visible) {
      flash.position.copy(target);
      flash.scale.setScalar(k * (0.72 + 1.62 * ease(dt / 0.52)));
      flash.material.opacity = 0.8 * (1 - dt / 0.52);
    }
    sparks.visible = dt >= 0 && dt < 1;
    if (sparks.visible) {
      const size = k * 0.115 * (1 - dt * dt);
      spark.scale.set(size, size * 2.4, size);
      directions.forEach((v, i) => {
        spark.position.copy(target).addScaledVector(v, 1 - (1 - dt) ** 3);
        spark.position.y += k * (2 * dt - 3.2 * dt * dt);
        spark.rotation.set(i, 0, 8 * dt + i);
        spark.updateMatrix();
        sparks.setMatrixAt(i, spark.matrix);
      });
      sparks.instanceMatrix.needsUpdate = true;
    }
  };
}

/**
 * オリジナルの怪獣「モリザウルス」（単位はメートル。呼ぶ側で k 倍する）。
 * 丸みのある緑の体に、明るいお腹、背中に葉っぱのような板、大きな目と困り眉、短い腕。口は開け閉めでき、口の中が光る。
 */
function makeMonster() {
  const mat = (color, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.65, ...extra });
  const body = mat(COLORS.body), belly = mat(COLORS.belly), plate = mat(COLORS.plate), white = mat(0xffffff, { roughness: 0.3 }),
        black = mat(0x1d1d1d, { roughness: 0.3 }), brow = mat(COLORS.brow), claw = mat(COLORS.claw);
  const mesh = (parent, geo, m, x, y, z, s = null, r = null) => {
    const o = new THREE.Mesh(geo, m);
    o.position.set(x, y, z);
    if (s) o.scale.set(...s);
    if (r) o.rotation.set(...r);
    o.castShadow = false;
    parent.add(o);
    return o;
  };
  const root = new THREE.Group();
  // 胴体：下が太く、上へ向かって首へ細くなる（地面の下まで続く）
  const outline = new THREE.SplineCurve([[0, -9], [3.3, -9], [3.7, -5], [3.6, -1], [3.2, 2], [2.6, 4.5], [2.0, 6], [1.7, 7.2], [0, 7.4]]
    .map(([r, y]) => new THREE.Vector2(r, y)));
  const torso = mesh(root, new THREE.LatheGeometry(outline.getPoints(30), 30), body, 0, 0, 0);
  mesh(torso, new THREE.SphereGeometry(1, 24, 16), belly, 0, -0.5, 2.7, [2.6, 5.2, 1.2]);
  // 背中の葉っぱのような板（上から下へ）
  for (let i = 0; i < 6; i++) {
    const s = 1.1 + Math.sin((i / 5) * Math.PI) * 0.7;
    mesh(torso, new THREE.SphereGeometry(1, 14, 10), plate, 0, 6.6 - i * 1.9, -1.9 - Math.sin((i / 5) * Math.PI) * 1.2, [0.22, s * 1.3, s * 0.9], [-0.25, 0, 0]);
  }
  // 腕：短く太い。爪は白
  const arm = (sx) => {
    const a = new THREE.Group();
    a.position.set(sx * 3.1, 3.4, 1.0);
    torso.add(a);
    mesh(a, new THREE.CapsuleGeometry(0.75, 2.4, 6, 12), body, 0, -1.4, 0.4, null, [0.35, 0, sx * 0.25]);
    const hand = mesh(a, new THREE.SphereGeometry(0.85, 14, 10), body, sx * 0.4, -2.8, 1.1);
    for (let j = -1; j <= 1; j++) mesh(hand, new THREE.ConeGeometry(0.18, 0.6, 8), claw, j * 0.35, -0.2, 0.8, null, [Math.PI / 2, 0, 0]);
    return a;
  };
  const armL = arm(-1), armR = arm(1);
  // 頭：丸い頭と、前に出た口。下あごは開け閉めできる
  const head = new THREE.Group();
  head.position.set(0, 7.9, 0.4);
  torso.add(head);
  mesh(head, new THREE.SphereGeometry(1.9, 24, 18), body, 0, 0.3, 0, [1, 0.88, 1.12]);
  mesh(head, new THREE.SphereGeometry(1.35, 20, 14), body, 0, -0.2, 1.8, [1, 0.68, 1.25]);
  for (let j = 0; j < 6; j++) mesh(head, new THREE.ConeGeometry(0.13, 0.4, 6), claw, -0.75 + j * 0.3, -0.75, 2.5 - Math.abs(j - 2.5) * 0.12, null, [Math.PI, 0, 0]);
  const jaw = new THREE.Group();
  jaw.position.set(0, -0.65, 0.6);
  head.add(jaw);
  mesh(jaw, new THREE.SphereGeometry(1.2, 18, 12), belly, 0, -0.25, 1.15, [1, 0.38, 1.3]);
  const mouthGlow = mesh(head, new THREE.SphereGeometry(0.6, 16, 12),
    new THREE.MeshBasicMaterial({ color: COLORS.pink, transparent: true, opacity: 0.91, depthWrite: false }), 0, -0.91, 3.05);
  const pupils = new THREE.Group(), crosses = new THREE.Group(), smiles = new THREE.Group();
  head.add(pupils, crosses, smiles);
  for (const sx of [-1, 1]) {
    const x = sx * 0.86;
    mesh(head, new THREE.SphereGeometry(0.54, 16, 12), white, x, 0.93, 1.6);
    mesh(pupils, new THREE.SphereGeometry(0.25, 12, 8), black, x * 0.94, 0.91, 2.04);
    mesh(pupils, new THREE.BoxGeometry(0.9, 0.18, 0.3), brow, x, 1.48, 1.72, null, [0, 0, sx * 0.35]);
    for (const sign of [-1, 1]) {
      mesh(crosses, new THREE.BoxGeometry(0.88, 0.15, 0.14), black, x, 0.95, 2.17, null, [0, 0, sign * Math.PI / 4]);
    }
    mesh(smiles, new THREE.TorusGeometry(0.27, 0.08, 6, 12, Math.PI), black, x, 0.84, 2.14);
  }
  // 負けた時は頭の上を星がくるくる回る。
  const dizzy = new THREE.Group();
  dizzy.position.y = 2.45;
  dizzy.rotation.x = 0.18;
  head.add(dizzy);
  const gold = new THREE.MeshBasicMaterial({ color: 0xffb800, side: THREE.DoubleSide });
  mesh(dizzy, new THREE.TorusGeometry(2.1, 0.035, 5, 36), gold, 0, 0, 0, null, [Math.PI / 2, 0, 0]);
  const starShape = new THREE.Shape();
  for (let i = 0; i < 10; i++) {
    const r = i % 2 ? 0.22 : 0.51, angle = TAU * i / 10;
    const x = r * Math.sin(angle), y = r * Math.cos(angle);
    if (i === 0) starShape.moveTo(x, y);
    else starShape.lineTo(x, y);
  }
  const star = new THREE.ShapeGeometry(starShape);
  const stars = Array.from({ length: 4 }, () => mesh(dizzy, star, gold, 0, 0, 0));
  return { root, body: torso, head, jaw, mouthGlow, armL, armR, pupils, crosses, smiles, dizzy, stars };
}
