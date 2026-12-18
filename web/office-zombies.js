// ゾンビ襲来の、ゾンビの群れ。web/zombie.glb（tools/rig_zombie.py で色と骨を付けたもの）を1体ずつ複製し、
// office-nav.js の zombieBodies が決めた位置・向きに置いて、すり足で歩く・つかみかかる・床に沈む姿勢を付ける。
// 形と色は全員で共有し、骨格だけを複製する（web/office-ren.js の makeModel）。襲来が始まるまでモデルは読み込まない。

/** 位置・向き・沈み方は全端末で同じ（nav が決める）。ここでは手足の振り方だけを決める */
export function createZombieHorde(THREE, k, scene, nav) {
  const group = new THREE.Group();
  group.name = 'zombies';
  group.visible = false;
  scene.add(group);
  const bodies = [];
  let make = null, hip = 0.735, loading = null, retryAt = 0;

  function load() {
    if (make || loading || performance.now() < retryAt) return;
    loading = import('/static/office-ren.js')
      .then(async (m) => {
        const template = await m.loadModel('zombie');
        hip = m.MODELS.zombie.hipY;
        make = () => m.makeModel(THREE, k, 'zombie', template);
      })
      .catch((error) => {
        console.warn('ゾンビのモデルを読み込めなかったため、群れを表示しません。', error);
        retryAt = performance.now() + 15000;
      })
      .finally(() => { loading = null; });
  }

  function body() {
    const b = make();
    b.yaw = null;
    group.add(b.root);
    return b;
  }

  /**
   * 1体の姿勢。z は zombieBodies の1体分 {x, y, yaw, state, phase, t, sink, lurch}。
   * 歩く：前かがみで両腕を前に突き出し、片足を引きずる。lurch（0〜1）で、引きずる足・首のかしげ方・揺れの位相が1体ずつ違う。
   * つかみかかる：相手の前で、1.3秒ごとに身を乗り出して腕を振り下ろす。沈む：腕を上げてもがきながら床に消える。
   */
  function pose(b, z, dt) {
    if (b.yaw == null) b.yaw = z.yaw;
    else {
      let d = z.yaw - b.yaw;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      b.yaw += Math.sign(d) * Math.min(Math.abs(d), 3 * dt);   // ゆっくり向きを変える
    }
    const sink = z.sink * z.sink;
    b.root.position.set(z.x, -sink * 1.9 * k, -z.y);
    b.root.rotation.y = b.yaw;
    const drag = z.lurch < 0.5;                // true：右足を引きずる
    let lean, bob, sway, armX, armZ, thighL, thighR, kneeL, kneeR, reach = 0;
    if (z.state === 'walk') {
      const ph = z.phase + z.lurch * 6, sw = Math.sin(ph);
      const big = 0.4, small = 0.16;
      thighL = -sw * (drag ? big : small);
      thighR = sw * (drag ? small : big);
      kneeL = 0.08 + 0.5 * Math.max(0, Math.cos(ph));
      kneeR = 0.08 + 0.5 * Math.max(0, -Math.cos(ph));
      lean = 0.2;
      bob = 0.03 * Math.cos(2 * ph);
      sway = 0.1 * sw;
      armX = -1.42 + 0.12 * Math.sin(ph * 0.5 + z.lurch * 3);
      armZ = 0.12;
      reach = 0.08 * Math.sin(ph);
    } else {
      const c = ((Math.max(0, z.t) + z.lurch * 1.3) % 1.3) / 1.3;
      const lunge = Math.sin(c * Math.PI) ** 2;
      thighL = thighR = -0.2 * lunge;
      kneeL = kneeR = 0.3 * lunge;
      lean = 0.28 + 0.4 * lunge;
      bob = -0.05 * lunge;
      sway = 0.06 * Math.sin(z.t * 2.3 + z.lurch * 5);
      armX = -1.6 + 0.6 * lunge;
      armZ = 0.2 - 0.14 * lunge;
    }
    if (sink > 0) {
      const s = Math.min(1, z.sink * 1.6);
      armX += (-2.7 - armX) * s;               // 沈みながら、腕を上げてもがく
      armZ += (0.35 - armZ) * s;
      reach = Math.sin(z.t * 14) * 0.25 * s;
    }
    b.pelvis.position.set(0, (hip + bob) * k, 0);
    b.pelvis.rotation.set(lean, 0, sway);
    b.torso.position.z = 0;
    b.torso.rotation.x = 0.14;                 // 背中を丸める
    // 体を前に倒しても、脚は下へ向ける
    b.L.thigh.rotation.x = thighL - lean;
    b.R.thigh.rotation.x = thighR - lean;
    b.L.thigh.position.z = b.R.thigh.position.z = 0;
    b.L.knee.rotation.x = kneeL;
    b.R.knee.rotation.x = kneeR;
    b.armL.rotation.x = armX + reach;
    b.armR.rotation.x = armX - reach;
    b.armL.rotation.z = -armZ;
    b.armR.rotation.z = armZ;
    b.sync();
    // 首を前に突き出して前を見る。かしげ方は1体ずつ違う
    b.head.rotation.x = -0.32;
    b.head.rotation.z = (z.lurch - 0.5) * 0.7;
  }

  /**
   * plan：nav.zombiePlan の結果（襲来がない・取りやめた時は null）、sec：襲来が始まってからの秒、dt：前のフレームからの秒。
   * 初めて出る時にモデルを読み込む。読み込むまでは、群れを出さない（人の動きはそのまま進む）。
   */
  function update(plan, sec, dt) {
    const list = plan ? nav.zombieBodies(plan, sec) : null;
    if (!list?.some(Boolean)) {
      group.visible = false;
      return false;
    }
    if (!make) {
      load();
      group.visible = false;
      return false;
    }
    group.visible = true;
    while (bodies.length < list.length) bodies.push(body());
    bodies.forEach((b, i) => {
      const z = list[i];
      b.root.visible = !!z;
      if (z) pose(b, z, dt);
      else b.yaw = null;
    });
    return true;
  }

  return { update, preload: load };
}
